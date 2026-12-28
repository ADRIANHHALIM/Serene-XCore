import React, { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remend from 'remend';

const plugins = [remarkGfm];
const components = {
  // Model output must never load a remote image from the clinical workspace.
  img: ({ alt }) => alt || null,
  a: ({ href, children }) => /^https?:\/\//i.test(href || '')
    ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    : children,
  table: ({ children }) => <div className="ws-md-table"><table>{children}</table></div>,
};

export default memo(function CopilotMarkdown({ text, streaming = false }) {
  // Complete partial delimiters for display only. Keep the original response intact.
  const source = streaming ? remend(text, { linkMode: 'text-only' }) : text;
  return (
    <div className="ws-markdown">
      <Markdown skipHtml remarkPlugins={plugins} components={components}>{source}</Markdown>
    </div>
  );
});
