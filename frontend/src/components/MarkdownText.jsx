import { Fragment } from 'react';

// Text from the LLM (summaries, synopses, Ask answers) comes with a little
// Markdown: "#" headings or lines that are only bold, used as section titles;
// "*", "-" and numbered lists, nested by indentation; **bold** and *italic*.
// This shows those as such. It is not a full Markdown renderer, and every
// piece of text goes through React, which escapes it. ``renderText`` turns
// plain runs of text into elements (the Ask page's [n] citation links).

const HEADING = /^(?:#{1,6}\s+(.+)|\*\*([^*]+)\*\*:?)$/;
const ITEM = /^(\s*)(?:([*\-•])|(\d+)[.)])\s+(.*)$/;
const EMPHASIS = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g;

function inline(text, renderText) {
  return text.split(EMPHASIS).map((part, i) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) {
      return <strong key={i}>{inline(part.slice(2, -2), renderText)}</strong>;
    }
    if (/^\*[^*\s][^*]*\*$/.test(part)) {
      return <em key={i}>{inline(part.slice(1, -1), renderText)}</em>;
    }
    return <Fragment key={i}>{renderText ? renderText(part) : part}</Fragment>;
  });
}

function blocks(text) {
  const result = [];
  let paragraph = [];
  let list = null; // { ordered, items: [{ text, children: [] }] }
  const endParagraph = () => {
    if (paragraph.length) result.push({ type: 'p', text: paragraph.join(' ') });
    paragraph = [];
  };
  const endList = () => {
    if (list) result.push({ type: 'list', ...list });
    list = null;
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const heading = line.match(HEADING);
    const item = raw.match(ITEM);
    if (!line) {
      endParagraph();
      endList();
    } else if (heading) {
      endParagraph();
      endList();
      result.push({
        type: 'h',
        text: (heading[1] || heading[2]).replace(/:$/, ''),
      });
    } else if (item) {
      endParagraph();
      const [, indent, , number, itemText] = item;
      const ordered = Boolean(number);
      const parent = list?.items[list.items.length - 1];
      if (indent.length >= 2 && parent) {
        parent.children.push(itemText);
      } else {
        if (list && list.ordered !== ordered) endList();
        if (!list) list = { ordered, items: [] };
        list.items.push({ text: itemText, children: [] });
      }
    } else {
      endList();
      paragraph.push(line);
    }
  }
  endParagraph();
  endList();
  return result;
}

// A summary's last section, its takeaways, gets the highlighter.
const TAKEAWAYS = /^(key\s+)?takeaways?\b|^(points?|idées?)\s+(à retenir|clés)|^à retenir/i;

// Groups the blocks under their headings, so a section can be marked.
function sections(list) {
  const result = [{ heading: null, blocks: [] }];
  list.forEach((block) => {
    if (block.type === 'h') result.push({ heading: block, blocks: [] });
    else result[result.length - 1].blocks.push(block);
  });
  return result.filter((section) => section.heading || section.blocks.length);
}

export default function MarkdownText({
  text,
  renderText,
  className = 'space-y-2 text-sm text-gray-700',
  headingClassName = 'font-semibold text-gray-800 pt-1',
  highlightTakeaways = false,
  // Section titles sit one level under the page heading the text is in:
  // h3 under an h2 (Today's chapters, the episode page), h4 under an h3.
  headingLevel = 4,
}) {
  const all = blocks(text);
  const opts = { renderText, headingClassName, Heading: `h${headingLevel}` };
  if (highlightTakeaways) {
    return (
      <div className={className}>
        {sections(all).map((section, i) => {
          const body = (
            <>
              {section.heading && renderBlock(section.heading, 'h', opts)}
              {section.blocks.map((block, j) => renderBlock(block, j, opts))}
            </>
          );
          return section.heading && TAKEAWAYS.test(section.heading.text) ? (
            <div key={i} className="highlight -mx-3 px-3 py-2 rounded space-y-2">
              {body}
            </div>
          ) : (
            <Fragment key={i}>{body}</Fragment>
          );
        })}
      </div>
    );
  }
  return (
    <div className={className}>
      {all.map((block, i) => renderBlock(block, i, opts))}
    </div>
  );
}

// Paragraphs and list items wrap "pretty": no single word left alone on
// the last line.
function renderBlock(block, i, opts) {
  const { renderText, headingClassName, Heading } = opts;
  if (block.type === 'h') {
    return (
      <Heading key={i} className={headingClassName}>
        {inline(block.text, renderText)}
      </Heading>
    );
  }
  if (block.type === 'list') {
    const List = block.ordered ? 'ol' : 'ul';
    return (
      <List key={i} className={`${block.ordered ? 'list-decimal' : 'list-disc'} pl-5 space-y-1`}>
        {block.items.map((item, j) => (
          <li key={j} className="text-pretty">
            {inline(item.text, renderText)}
            {item.children.length > 0 && (
              <ul className="list-[circle] pl-5 mt-1 space-y-1">
                {item.children.map((child, k) => (
                  <li key={k} className="text-pretty">{inline(child, renderText)}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </List>
    );
  }
  return (
    <p key={i} className="text-pretty">
      {inline(block.text, renderText)}
    </p>
  );
}
