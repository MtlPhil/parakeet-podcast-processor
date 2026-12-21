import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  getBlogs, getBlog, createBlog,
  getLinkedInPosts, getLinkedInPost, createLinkedInPost,
  getEpisodes,
} from '../api/client';
import { useJobPoller } from '../hooks/useJobPoller';
import JobProgress from '../components/JobProgress';
import ProviderSelect from '../components/ProviderSelect';
import LanguageToggle from '../components/LanguageToggle';
import { languageOf, useMe } from '../hooks/useMe';
import { useLanguagePick } from '../hooks/useLanguagePick';
import { Tabs, TabPanel } from '../components/Tabs';
import PostText from '../components/PostText';
import { LoadError } from '../components/PageState';
import { ArrowLeft } from '../components/Icons';

const KINDS = { linkedin: 'LinkedIn post', blog: 'Blog post' };

// What identifies a post: its file name without ".md". Two posts on the same
// episode or topic share their slug, so the slug alone would open the newest.
const postName = (post) => post.filename.replace(/\.md$/, '');

// A post's text in the chosen language, with a note when a post made
// before French versions existed has only English.
function PostBody({ kind, post, language, onLanguage }) {
  const french = language === 'fr' && post.content_fr;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <LanguageToggle value={language} onChange={onLanguage} />
        {language === 'fr' && !post.content_fr && (
          <span className="text-xs text-gray-600">Aucune version française pour ce billet.</span>
        )}
      </div>
      <PostText kind={kind} text={french ? post.content_fr : post.content} />
    </>
  );
}

// One post, at its own address (/blogs/<kind>/<name>), so a reload or the
// back button keeps it and other pages can link to it.
function PostView({ kind, name }) {
  const { me } = useMe();
  const [picked, pick] = useLanguagePick();
  const [post, setPost] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(
    () =>
      (kind === 'blog' ? getBlog(name) : getLinkedInPost(name))
        .then((p) => {
          setError(null);
          setPost(p);
        })
        .catch((e) => setError(e.message)),
    [kind, name]
  );
  useEffect(() => { load(); }, [load]);

  const back = (
    <Link to={kind === 'blog' ? '/blogs?tab=blog' : '/blogs'} className="inline-block text-sm link hover:underline mb-4">
      <ArrowLeft /> All posts
    </Link>
  );
  if (error) return <div>{back}<LoadError message={error} onRetry={load} /></div>;
  if (!post) return <div>{back}<p role="status" className="text-sm text-gray-600">Loading…</p></div>;
  return (
    <article>
      {back}
      <p className="text-xs font-medium text-gray-600">{KINDS[kind]}</p>
      <h1 className="font-display text-3xl sm:text-4xl font-bold leading-tight text-balance mb-1 max-w-prose">{post.title}</h1>
      <p className="text-sm text-gray-600 mb-5">
        {post.date}
        {post.podcast_title && ` · ${post.podcast_title}`}
        {post.final_grade && ` · Grade ${post.final_grade}`}
        {post.final_score && ` (${post.final_score}/100)`}
      </p>
      <PostBody kind={kind} post={post} language={languageOf(me, picked)} onLanguage={pick} />
    </article>
  );
}

function PostList({ kind, posts }) {
  if (posts.length === 0) {
    return (
      <p className="text-gray-600 text-sm">
        {kind === 'blog'
          ? 'No blog posts yet. “Write a post” writes one from a day\'s digests on a topic you choose.'
          : 'No LinkedIn posts yet. “Write a post” writes one from an episode\'s summary.'}
      </p>
    );
  }
  return (
    <ul className="border-t-2 border-ink divide-y">
      {posts.map((p) => (
        <li key={p.filename}>
          <Link
            to={`/blogs/${kind}/${encodeURIComponent(postName(p))}`}
            className="group block py-4"
          >
            <h3 className="font-display text-xl font-bold leading-tight group-hover:underline decoration-cover-deep decoration-2 underline-offset-4">{p.title}</h3>
            <p className="text-sm text-gray-600 mt-1">
              {p.date}
              {p.podcast_title && ` · ${p.podcast_title}`}
              {p.final_grade && ` · Grade ${p.final_grade}`}
              {p.final_score && ` (${p.final_score}/100)`}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function BlogPosts() {
  const { kind, name } = useParams();
  if (kind && name) return <PostView kind={kind === 'blog' ? 'blog' : 'linkedin'} name={name} />;
  return <PostIndex />;
}

function PostIndex() {
  // In the address, so a reload or the back button keeps the tab.
  const [searchParams, setSearchParams] = useSearchParams();
  const mode = searchParams.get('tab') === 'blog' ? 'blog' : 'linkedin';
  const setMode = (value) => setSearchParams(value === 'blog' ? { tab: 'blog' } : {}, { replace: true });

  // LinkedIn state
  const [linkedinPosts, setLinkedinPosts] = useState([]);
  const [episodes, setEpisodes] = useState([]);
  const [podcastId, setPodcastId] = useState('');
  const [episodeId, setEpisodeId] = useState('');
  const [linkedinProvider, setLinkedinProvider] = useState('');

  // Blog (theme-based) state
  const [blogs, setBlogs] = useState([]);
  const [topic, setTopic] = useState('');
  const [date, setDate] = useState('');
  const [blogProvider, setBlogProvider] = useState('');

  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState(null);
  const { job, isPolling, startPolling } = useJobPoller();

  const loadLinkedin = useCallback(
    () => getLinkedInPosts().then(setLinkedinPosts).catch((e) => setError(e.message)),
    []
  );

  const loadBlogs = useCallback(
    () => getBlogs().then(setBlogs).catch((e) => setError(e.message)),
    []
  );

  useEffect(() => {
    loadLinkedin();
    loadBlogs();
    getEpisodes({ status: 'processed' }).then(setEpisodes).catch((e) => setError(e.message));
  }, [loadLinkedin, loadBlogs]);

  useEffect(() => {
    if (job?.status === 'completed') {
      loadLinkedin();
      loadBlogs();
    }
  }, [job?.status, loadLinkedin, loadBlogs]);

  // Distinct podcasts derived from the processed-episode list, for the
  // first-level dropdown.
  const podcasts = Object.values(
    episodes.reduce((acc, ep) => {
      acc[ep.podcast_id] = { id: ep.podcast_id, title: ep.podcast_title };
      return acc;
    }, {})
  ).sort((a, b) => (a.title || '').localeCompare(b.title || ''));

  const episodesForPodcast = episodes
    .filter((ep) => String(ep.podcast_id) === String(podcastId))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const handlePodcastChange = (id) => {
    setPodcastId(id);
    setEpisodeId('');
  };

  const handleCreateLinkedin = async (e) => {
    e.preventDefault();
    try {
      const result = await createLinkedInPost({
        episode_id: Number(episodeId),
        provider: linkedinProvider || undefined,
      });
      startPolling(result.job_id);
      setShowForm(false);
    } catch (e) {
      setError(e.message);
    }
  };

  const handleCreateBlog = async (e) => {
    e.preventDefault();
    try {
      const result = await createBlog({
        topic,
        date: date || undefined,
        target_grade: 91.0,
        provider: blogProvider || undefined,
      });
      startPolling(result.job_id);
      setShowForm(false);
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="font-display text-4xl sm:text-5xl font-extrabold uppercase leading-[0.95] tracking-tight">Posts</h1>
        <button
          onClick={() => setShowForm(!showForm)}
          aria-expanded={showForm}
          className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft"
        >
          Write a post
        </button>
      </div>

      <Tabs
        idPrefix="posts"
        label="Kind of post"
        value={mode}
        onChange={setMode}
        className="mb-6"
        tabs={[
          { id: 'linkedin', label: 'LinkedIn posts' },
          { id: 'blog', label: 'Blog posts' },
        ]}
      />

      {error && <p role="alert" className="text-red-700 text-sm mb-4">{error}</p>}

      {showForm && mode === 'linkedin' && (
        <form onSubmit={handleCreateLinkedin} className="border-2 border-ink rounded p-4 mb-6 space-y-3">
          <div>
            <label htmlFor="li-podcast" className="block text-sm font-medium text-gray-700 mb-1">Podcast</label>
            <select
              id="li-podcast"
              value={podcastId}
              onChange={(e) => handlePodcastChange(e.target.value)}
              required
              className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
            >
              <option value="" disabled>Select a podcast…</option>
              {podcasts.map((p) => (
                <option key={p.id} value={p.id}>{p.title}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="li-episode" className="block text-sm font-medium text-gray-700 mb-1">Episode</label>
            <select
              id="li-episode"
              value={episodeId}
              onChange={(e) => setEpisodeId(e.target.value)}
              required
              disabled={!podcastId}
              className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink disabled:bg-gray-100"
            >
              <option value="" disabled>
                {podcastId ? 'Select an episode…' : 'Select a podcast first'}
              </option>
              {episodesForPodcast.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {(ep.date || '').slice(0, 10)} - {ep.title}
                </option>
              ))}
            </select>
            <p className="text-xs text-gray-600 mt-1">
              Generates one post in English and one in Quebec French, based on this episode&apos;s
              summary and written in your tone (Settings).
            </p>
          </div>
          <div>
            <label htmlFor="li-model" className="block text-sm font-medium text-gray-700 mb-1">Model</label>
            <ProviderSelect id="li-model" value={linkedinProvider} onChange={setLinkedinProvider} className="w-full" />
          </div>
          <button
            type="submit"
            disabled={isPolling || !episodeId}
            className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
          >
            {isPolling ? 'Generating…' : 'Generate LinkedIn post'}
          </button>
        </form>
      )}

      {showForm && mode === 'blog' && (
        <form onSubmit={handleCreateBlog} className="border-2 border-ink rounded p-4 mb-6 space-y-3">
          <div>
            <label htmlFor="blog-topic" className="block text-sm font-medium text-gray-700 mb-1">Topic</label>
            <input
              id="blog-topic"
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              required
              placeholder="e.g. AI's Impact on Software Development"
              className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink"
            />
          </div>
          <div>
            <label htmlFor="blog-date" className="block text-sm font-medium text-gray-700 mb-1">
              Digests from (defaults to today)
            </label>
            <input
              id="blog-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full max-w-[200px] border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ink box-border"
            />
          </div>
          <div>
            <label htmlFor="blog-model" className="block text-sm font-medium text-gray-700 mb-1">Model</label>
            <ProviderSelect id="blog-model" value={blogProvider} onChange={setBlogProvider} className="w-full" />
          </div>
          <button
            type="submit"
            disabled={isPolling}
            className="px-4 py-2 bg-ink text-white text-sm rounded hover:bg-ink-soft disabled:opacity-50"
          >
            {isPolling ? 'Generating…' : 'Generate blog post'}
          </button>
        </form>
      )}

      {job && <div className="mb-6"><JobProgress job={job} /></div>}

      <TabPanel idPrefix="posts" value={mode}>
        <PostList kind={mode} posts={mode === 'blog' ? blogs : linkedinPosts} />
      </TabPanel>
    </div>
  );
}
