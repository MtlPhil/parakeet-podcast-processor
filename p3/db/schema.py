"""Creating the schema and bringing an older database up to date.

The schema changes through numbered migrations. Each runs once per database,
in order, and is then recorded in ``schema_migrations``. To change the
schema, add a method and append it to ``Schema._MIGRATIONS``; never edit one
that has shipped.
"""

import logging
from typing import Optional

from .connection import Connection

logger = logging.getLogger(__name__)


class Schema(Connection):
    def __init__(self, db_path: Optional[str] = None):
        super().__init__(db_path)
        try:
            self._migrate()
            self._resync_sequences()
        except BaseException:
            self.close()
            raise

    def _migrate(self):
        """Run the migrations this database has not had yet."""
        self.conn.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations ("
            "version INTEGER PRIMARY KEY, "
            "applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)"
        )
        applied = self.conn.execute(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations"
        ).fetchone()[0]
        if applied > len(self._MIGRATIONS):
            raise RuntimeError(
                f"{self.db_path} was last opened by a newer version of P3 "
                f"(schema {applied}; this version knows {len(self._MIGRATIONS)})"
            )
        for version, migration in enumerate(self._MIGRATIONS, start=1):
            if version > applied:
                logger.info("Database migration %d: %s", version, migration.__name__)
                migration(self)
                self.conn.execute(
                    "INSERT INTO schema_migrations (version) VALUES (?)", (version,)
                )
        if applied < len(self._MIGRATIONS):
            # Write the schema changes to the database file now. A hard kill
            # soon after an upgrade otherwise leaves them only in the WAL, and
            # DuckDB has failed to replay a WAL holding an ALTER TABLE on
            # episodes, so the database would no longer open.
            self.conn.execute("CHECKPOINT")

    def _baseline(self):
        """Migration 1: the schema as of November 2026. Every statement is
        safe to repeat, because it also adopts databases made before
        migrations were numbered, at whatever point they had reached."""
        self.conn.execute("""
            CREATE SEQUENCE IF NOT EXISTS podcast_id_seq START 1
        """)
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS podcasts (
                id INTEGER PRIMARY KEY DEFAULT nextval('podcast_id_seq'),
                title VARCHAR NOT NULL,
                rss_url VARCHAR UNIQUE NOT NULL,
                category VARCHAR,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Migration: what kind of source this row is -- 'rss' (podcast feed),
        # 'youtube_channel' or 'youtube_video'. rss_url holds the source's
        # canonical URL whatever its type.
        self.conn.execute(
            "ALTER TABLE podcasts ADD COLUMN IF NOT EXISTS "
            "source_type VARCHAR DEFAULT 'rss'"
        )

        self.conn.execute("""
            CREATE SEQUENCE IF NOT EXISTS episode_id_seq START 1
        """)
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS episodes (
                id INTEGER PRIMARY KEY DEFAULT nextval('episode_id_seq'),
                podcast_id INTEGER REFERENCES podcasts(id),
                title VARCHAR NOT NULL,
                date TIMESTAMP,
                url VARCHAR UNIQUE NOT NULL,
                file_path VARCHAR,
                duration_seconds INTEGER,
                status VARCHAR DEFAULT 'downloaded',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        # Migration: language detected from the audio when it was transcribed
        # (ISO 639-1 code such as 'en' or 'fr'); NULL until then.
        self.conn.execute(
            "ALTER TABLE episodes ADD COLUMN IF NOT EXISTS language VARCHAR"
        )
        # Migration: the show notes (the feed's episode description, or the
        # YouTube video's), used to name and spell hosts and guests. Filled in
        # by later fetches for episodes added before.
        self.conn.execute(
            "ALTER TABLE episodes ADD COLUMN IF NOT EXISTS description VARCHAR"
        )

        self.conn.execute("""
            CREATE SEQUENCE IF NOT EXISTS transcript_id_seq START 1
        """)
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS transcripts (
                id INTEGER PRIMARY KEY DEFAULT nextval('transcript_id_seq'),
                episode_id INTEGER REFERENCES episodes(id),
                speaker VARCHAR,
                timestamp_start REAL,
                timestamp_end REAL,
                text TEXT NOT NULL,
                confidence REAL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

        self.conn.execute("""
            CREATE SEQUENCE IF NOT EXISTS summary_id_seq START 1
        """)
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS summaries (
                id INTEGER PRIMARY KEY DEFAULT nextval('summary_id_seq'),
                episode_id INTEGER REFERENCES episodes(id),
                key_topics JSON,
                themes JSON,
                quotes JSON,
                startups JSON,
                digest_date DATE,
                full_summary TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        # Migration: long-form study-notes synopsis alongside full_summary.
        self.conn.execute(
            "ALTER TABLE summaries ADD COLUMN IF NOT EXISTS long_summary TEXT"
        )

        # Jobs table for background task tracking
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS jobs (
                id VARCHAR PRIMARY KEY,
                episode_id INTEGER,
                job_type VARCHAR NOT NULL,
                status VARCHAR DEFAULT 'pending',
                progress REAL DEFAULT 0.0,
                message VARCHAR,
                error TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                started_at TIMESTAMP,
                completed_at TIMESTAMP
            )
        """)
        # Migration: link jobs to a podcast (fetch jobs have no episode_id)
        self.conn.execute(
            "ALTER TABLE jobs ADD COLUMN IF NOT EXISTS podcast_id INTEGER"
        )
        # Migration: group the jobs of one scheduled daily run
        self.conn.execute("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS run_id VARCHAR")

        # Migration: who started a job (None for the daily run and the CLI)
        self.conn.execute("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS username VARCHAR")
        # Migration: what a fetch job fetches (a hand-picked selection, as a
        # JSON list of guids, and/or an episode limit), so a retry repeats it
        self.conn.execute(
            "ALTER TABLE jobs ADD COLUMN IF NOT EXISTS episode_guids VARCHAR"
        )
        self.conn.execute(
            "ALTER TABLE jobs ADD COLUMN IF NOT EXISTS max_episodes INTEGER"
        )
        # Migration: Quebec French versions of the digest, next to English
        for column, kind in (
            ("full_summary_fr", "TEXT"),
            ("long_summary_fr", "TEXT"),
            ("key_topics_fr", "JSON"),
            ("themes_fr", "JSON"),
        ):
            self.conn.execute(
                f"ALTER TABLE summaries ADD COLUMN IF NOT EXISTS {column} {kind}"
            )

        # Users, signed in through the reverse proxy. Podcasts and episodes
        # are shared rows processed once; these tables say who sees what.
        # A user sees the podcasts they subscribe to and the episodes linked
        # to them. Deleting an episode unlinks it and leaves a tombstone, so
        # the user's own fetches never bring it back unless hand-picked.
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                username VARCHAR PRIMARY KEY,
                display_name VARCHAR,
                email VARCHAR,
                role VARCHAR DEFAULT 'user',
                settings JSON,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        # Built-in sign-in (P3_AUTH=local, see p3/api/auth.py): a password
        # hash per user, and sessions keyed by the SHA-256 of their token.
        self.conn.execute(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash VARCHAR"
        )
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash VARCHAR PRIMARY KEY,
                username VARCHAR NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                expires_at TIMESTAMP NOT NULL
            )
        """)
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS user_podcasts (
                username VARCHAR NOT NULL,
                podcast_id INTEGER NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (username, podcast_id)
            )
        """)
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS user_episodes (
                username VARCHAR NOT NULL,
                episode_id INTEGER NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (username, episode_id)
            )
        """)
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS user_deleted_episodes (
                username VARCHAR NOT NULL,
                url VARCHAR NOT NULL,
                PRIMARY KEY (username, url)
            )
        """)
        for column, kind in (
            ("title", "VARCHAR"),
            ("podcast_title", "VARCHAR"),
            ("deleted_at", "TIMESTAMP"),
        ):
            self.conn.execute(
                f"ALTER TABLE user_deleted_episodes ADD COLUMN IF NOT EXISTS "
                f"{column} {kind}"
            )
        # Migration: deletions used to be remembered by episode id, which kept
        # the whole episode in the database. They are now remembered by URL.
        has_old = self.conn.execute(
            "SELECT 1 FROM information_schema.tables "
            "WHERE table_name = 'user_hidden_episodes'"
        ).fetchone()
        if has_old:
            self.conn.execute("""
                INSERT OR IGNORE INTO user_deleted_episodes (username, url, title)
                SELECT h.username, e.url, e.title FROM user_hidden_episodes h
                JOIN episodes e ON e.id = h.episode_id
            """)
            self.conn.execute("DROP TABLE user_hidden_episodes")

        # Small key-value store for app state that must survive restarts
        # (e.g. the date of the last scheduled daily run).
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS app_state (
                key VARCHAR PRIMARY KEY,
                value VARCHAR
            )
        """)

        # Indexes for common query patterns.
        #
        # episodes.status is deliberately not indexed: DuckDB executes an
        # UPDATE of an indexed column as delete+reinsert, which violates the
        # foreign keys from transcripts/summaries once they reference the
        # episode. Older databases may still carry the index, so drop it.
        self.conn.execute("DROP INDEX IF EXISTS idx_episodes_status")
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_episodes_url ON episodes(url)"
        )
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_transcripts_episode_id ON transcripts(episode_id)"
        )
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_summaries_digest_date ON summaries(digest_date)"
        )
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_summaries_episode_id ON summaries(episode_id)"
        )
        self.conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status)")
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_jobs_episode_id ON jobs(episode_id)"
        )

    def _ask_index(self):
        """Migration 2: Ask's passage index and conversations."""
        # Ask: passages of each episode (see p3/chunker.py) with their
        # embeddings, and the BM25 term table over them. Ids are assigned
        # under _chunk_lock rather than by a sequence, so a hard kill can't
        # leave a sequence behind the rows (see _resync_sequences). No
        # foreign keys: chunks are written and deleted with their episode.
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS chunks (
                id INTEGER PRIMARY KEY,
                episode_id INTEGER NOT NULL,
                seq INTEGER NOT NULL,
                kind VARCHAR NOT NULL,
                start_s DOUBLE,
                end_s DOUBLE,
                text VARCHAR NOT NULL,
                prefix VARCHAR,
                language VARCHAR,
                n_terms INTEGER NOT NULL,
                embedding FLOAT[],
                embed_model VARCHAR,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_chunks_episode_id ON chunks(episode_id)"
        )
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS chunk_terms (
                chunk_id INTEGER NOT NULL,
                episode_id INTEGER NOT NULL,
                term VARCHAR NOT NULL,
                tf INTEGER NOT NULL
            )
        """)
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_chunk_terms_term ON chunk_terms(term)"
        )
        # Ask conversations. Messages keep what produced them (passages and
        # scores, timings, model and prompt versions) so any answer can be
        # explained and reproduced.
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS ask_threads (
                id VARCHAR PRIMARY KEY,
                username VARCHAR NOT NULL,
                title VARCHAR,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS ask_messages (
                id VARCHAR PRIMARY KEY,
                thread_id VARCHAR NOT NULL,
                role VARCHAR NOT NULL,
                content VARCHAR NOT NULL,
                citations JSON,
                retrieval JSON,
                timings JSON,
                models JSON,
                rating INTEGER,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)

    def _job_args(self):
        """Migration 3: what a writing job was asked for (topic, date,
        model...), as JSON, so it can be retried as it was."""
        self.conn.execute("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS args VARCHAR")

    def _episode_guid(self):
        """Migration 4: the feed's own id for an episode (RSS ``guid``),
        which stays when the feed moves the episode to a new audio URL, and
        the same for an episode a user deleted, with its podcast. Not
        indexed: filling it in is an UPDATE (see the gotcha on indexes)."""
        self.conn.execute("ALTER TABLE episodes ADD COLUMN IF NOT EXISTS guid VARCHAR")
        for column, kind in (("podcast_id", "INTEGER"), ("guid", "VARCHAR")):
            self.conn.execute(
                f"ALTER TABLE user_deleted_episodes ADD COLUMN IF NOT EXISTS "
                f"{column} {kind}"
            )

    def _episode_speakers(self):
        """Migration 5: who each anonymous speaker label of a transcript is
        (see p3/speakers.py), and the names speaking in each Ask passage,
        most talk first."""
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS episode_speakers (
                episode_id INTEGER NOT NULL,
                label VARCHAR NOT NULL,
                name VARCHAR,
                role VARCHAR,
                seconds DOUBLE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        self.conn.execute(
            "ALTER TABLE chunks ADD COLUMN IF NOT EXISTS speakers VARCHAR"
        )

    def _citation_flags(self):
        """Migration 6: the citations of an Ask answer its user flagged as
        not supporting their sentence, as a JSON list of citation numbers."""
        self.conn.execute(
            "ALTER TABLE ask_messages ADD COLUMN IF NOT EXISTS flagged VARCHAR"
        )

    def _speaker_voices(self):
        """Migration 7: each speaker label's voice fingerprint (the
        diarization model's embedding), stored with the transcript, so a
        show's host is recognized in its later episodes (p3/speakers.py)."""
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS speaker_voices (
                episode_id INTEGER NOT NULL,
                label VARCHAR NOT NULL,
                embedding FLOAT[] NOT NULL
            )
        """)

    def _repeated_passages(self):
        """Migration 8: transcript passages mostly said again in another
        episode of the same show (sponsor reads, sign-offs), which Ask leaves
        out, flagged for the whole library."""
        self.conn.execute(
            "ALTER TABLE chunks ADD COLUMN IF NOT EXISTS repeated BOOLEAN "
            "DEFAULT FALSE"
        )
        podcasts = self.conn.execute(
            "SELECT DISTINCT e.podcast_id FROM chunks c "
            "JOIN episodes e ON e.id = c.episode_id"
        ).fetchall()
        for (podcast_id,) in podcasts:
            self._flag_repeated(podcast_id)

    def _flag_repeated(self, podcast_id: int) -> int:
        """Set ``chunks.repeated`` for a show's transcript passages from
        ``chunker.repeated_passages``. Returns how many are."""
        from p3.chunker import repeated_passages

        rows = self.conn.execute(
            "SELECT c.id, c.episode_id, c.text FROM chunks c "
            "JOIN episodes e ON e.id = c.episode_id "
            "WHERE e.podcast_id = ? AND c.kind = 'transcript'",
            (podcast_id,),
        ).fetchall()
        repeated = sorted(repeated_passages(rows))
        with self.transaction():
            self.conn.execute(
                "UPDATE chunks SET repeated = (id IN (SELECT unnest(?::INTEGER[]))) "
                "WHERE episode_id IN (SELECT id FROM episodes WHERE podcast_id = ?)",
                [repeated, podcast_id],
            )
        return len(repeated)

    def _likes(self):
        """Migration 9: when a user liked an episode, kept with their link to
        it so it goes when the episode leaves their library, and what an
        episode they disliked was about (``recommend.taste_text``; NULL for a
        plain delete), so recommendations stay away from its like."""
        self.conn.execute(
            "ALTER TABLE user_episodes ADD COLUMN IF NOT EXISTS liked_at TIMESTAMP"
        )
        self.conn.execute(
            "ALTER TABLE user_deleted_episodes ADD COLUMN IF NOT EXISTS "
            "disliked VARCHAR"
        )

    _MIGRATIONS = (
        _baseline,
        _ask_index,
        _job_args,
        _episode_guid,
        _episode_speakers,
        _citation_flags,
        _speaker_voices,
        _repeated_passages,
        _likes,
    )

    def _resync_sequences(self):
        """Ensure each id sequence starts past its table's current max id.

        A hard-killed process can leave a sequence's persisted position
        behind the table's rows, so nextval() would hand out an existing id.

        Repair is only attempted when a sequence is actually behind. It takes
        four DDL statements (the column default depends on the sequence, so
        it must be detached first), and a process killed mid-way can leave a
        WAL that DuckDB cannot replay. Checking first keeps that window rare.
        A finished repair is checkpointed at once: DuckDB cannot replay a WAL
        holding ``SET DEFAULT nextval(...)`` at all, so until the next
        checkpoint a hard kill would leave a database that does not open.
        """
        repaired = False
        for table, seq in (
            ("podcasts", "podcast_id_seq"),
            ("episodes", "episode_id_seq"),
            ("transcripts", "transcript_id_seq"),
            ("summaries", "summary_id_seq"),
        ):
            max_id = self.conn.execute(
                f"SELECT COALESCE(MAX(id), 0) FROM {table}"
            ).fetchone()[0]
            needed = max_id + 1

            row = self.conn.execute(
                "SELECT last_value, start_value FROM duckdb_sequences() "
                "WHERE sequence_name = ?",
                [seq],
            ).fetchone()
            if row is None:
                continue  # sequence missing entirely; leave schema init to create it
            last_value, start_value = row
            next_from_seq = last_value + 1 if last_value is not None else start_value
            if needed <= next_from_seq:
                continue  # already healthy — no DDL needed

            self.conn.execute(f"ALTER TABLE {table} ALTER COLUMN id DROP DEFAULT")
            self.conn.execute(f"DROP SEQUENCE IF EXISTS {seq}")
            self.conn.execute(f"CREATE SEQUENCE {seq} START {needed}")
            self.conn.execute(
                f"ALTER TABLE {table} ALTER COLUMN id SET DEFAULT nextval('{seq}')"
            )
            repaired = True
        if repaired:
            self.conn.execute("CHECKPOINT")
