import { useEditorState, type Editor } from '@tiptap/react';
import { useUi } from '../store/uiStore';

const TEXT_COLORS = ['#e8e8ec', '#ff7b7b', '#ffb36b', '#ffe06b', '#7be08f', '#6bc8ff', '#a98bff', '#ff8bd1'];

/** Formatting bar shown above a note while it is being edited. Counter-scaled so it stays readable at any zoom. */
export function EditorToolbar({ editor, docked = false }: { editor: Editor; docked?: boolean }) {
  const zoom = useUi((s) => s.viewport.zoom);
  const st = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      highlight: e.isActive('highlight'),
      link: e.isActive('link'),
      center: e.isActive({ textAlign: 'center' })
    })
  });
  const btn = (label: string, title: string, active: boolean, run: () => void, cls = '') => (
    <button
      type="button"
      className={`tb ${active ? 'on' : ''} ${cls}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      onMouseDown={(e) => {
        e.preventDefault();
        run();
      }}
    >
      {label}
    </button>
  );
  const chain = () => editor.chain().focus();
  return (
    <div className={`editor-toolbar ${docked ? 'docked' : ''}`} style={docked ? undefined : { transform: `scale(${1 / zoom})` }} role="toolbar" aria-label="Text formatting">
      {btn('B', 'Bold (Ctrl+B)', st.bold, () => chain().toggleBold().run(), 'b')}
      {btn('I', 'Italic (Ctrl+I)', st.italic, () => chain().toggleItalic().run(), 'i')}
      {btn('U', 'Underline (Ctrl+U)', st.underline, () => chain().toggleUnderline().run(), 'u')}
      {btn('S', 'Strikethrough', st.strike, () => chain().toggleStrike().run(), 's')}
      {btn('</>', 'Code', st.code, () => chain().toggleCode().run())}
      <span className="sep" />
      {btn('H1', 'Large heading', st.h1, () => chain().toggleHeading({ level: 1 }).run())}
      {btn('H2', 'Small heading', st.h2, () => chain().toggleHeading({ level: 2 }).run())}
      <span className="sep" />
      {btn('•', 'Bulleted list', st.bullet, () => chain().toggleBulletList().run())}
      {btn('1.', 'Numbered list', st.ordered, () => chain().toggleOrderedList().run())}
      {btn('☑', 'Checklist', st.task, () => chain().toggleTaskList().run())}
      <span className="sep" />
      {btn('▍', 'Highlight', st.highlight, () => chain().toggleHighlight({ color: '#6b5a1e' }).run())}
      {btn('≡', 'Centre text', st.center, () => (st.center ? chain().setTextAlign('left').run() : chain().setTextAlign('center').run()))}
      {btn('🔗', 'Link', st.link, () => {
        if (st.link) {
          chain().unsetLink().run();
          return;
        }
        const url = window.prompt('Link address');
        if (url && /^(https?:\/\/|mailto:)/i.test(url.trim())) chain().setLink({ href: url.trim() }).run();
      })}
      <span className="sep" />
      {TEXT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          className="swatch-btn"
          title={`Text colour ${c}`}
          aria-label={`Text colour ${c}`}
          style={{ background: c }}
          onMouseDown={(e) => {
            e.preventDefault();
            if (c === TEXT_COLORS[0]) chain().unsetColor().run();
            else chain().setColor(c).run();
          }}
        />
      ))}
    </div>
  );
}
