import { useEffect, useRef, useState } from 'react';
import { useEditor, EditorContent, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TaskList, TaskItem } from '@tiptap/extension-list';
import Highlight from '@tiptap/extension-highlight';
import { TextStyle, Color } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import { Placeholder } from '@tiptap/extensions';
import { looksLikeMarkdown, markdownToHtml } from '../lib/markdown';
import { sanitizeNoteHtml } from '../lib/sanitize';
import { EditorToolbar } from './EditorToolbar';
import { takeTypeahead } from './typeahead';
import { LinkPicker, pickerFromEditor, type PickerAt, type PickerHandle } from './LinkPicker';

/** Replays buffered keystrokes through the editor's normal input handling (so "# " etc. still work). */
function replayTypeahead(editor: Editor): void {
  const keys = takeTypeahead();
  const view = editor.view;
  for (const k of keys) {
    if (k === 'Enter' || k === 'Backspace') {
      editor.commands.keyboardShortcut(k);
      continue;
    }
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (f) => f(view, from, to, k, () => view.state.tr.insertText(k, from, to)));
    if (!handled) view.dispatch(view.state.tr.insertText(k, from, to));
  }
}

interface Props {
  html: string;
  onChange(html: string): void;
  onExit(): void;
  placeholder?: string;
  showToolbar?: boolean;
  /** Toolbar sits in the page (full-screen documents) instead of floating above a card. */
  dockedToolbar?: boolean;
  className?: string;
}

export const noteExtensions = (placeholder: string) => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } }
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Highlight.configure({ multicolor: true }),
  TextStyle,
  Color,
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Placeholder.configure({ placeholder })
];

export function NoteEditor({ html, onChange, onExit, placeholder = 'Type something…', showToolbar = true, dockedToolbar = false, className = '' }: Props) {
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // the `[[` link picker
  const [picker, setPicker] = useState<PickerAt | null>(null);
  const pickerRef = useRef<PickerAt | null>(null);
  pickerRef.current = picker;
  const pickerApi = useRef<PickerHandle>(null);
  const syncPicker = (ed: Editor) => {
    const p = pickerRef.current;
    if (!p) return;
    const next = pickerFromEditor(ed, p.start);
    pickerRef.current = next;
    setPicker(next);
  };

  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current !== null) {
      changeRef.current(pending.current);
      pending.current = null;
    }
  };

  const editor = useEditor({
    extensions: noteExtensions(placeholder),
    content: sanitizeNoteHtml(html),
    editorProps: {
      attributes: { class: 'rich', spellcheck: 'true' },
      handleTextInput: (view, from, _to, text) => {
        // a second `[` straight after a first one opens the link picker
        if (text === '[' && from > 0 && view.state.doc.textBetween(from - 1, from, '\n') === '[') {
          const start = from - 1;
          setTimeout(() => {
            const ed = editorRef.current;
            if (!ed || ed.isDestroyed) return;
            const at = pickerFromEditor(ed, start);
            pickerRef.current = at;
            setPicker(at);
          });
        }
        return false;
      },
      handleKeyDown: (_view, event) => {
        if (pickerRef.current && pickerApi.current?.key(event)) {
          event.preventDefault();
          return true;
        }
        if (event.key === 'Escape') {
          flush();
          exitRef.current();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const dt = event.clipboardData;
        if (!dt || dt.types.includes('text/html')) return false;
        const text = dt.getData('text/plain');
        if (!text || !looksLikeMarkdown(text)) return false;
        editorRef.current?.commands.insertContent(markdownToHtml(text));
        return true;
      }
    },
    onSelectionUpdate: ({ editor: ed }) => syncPicker(ed),
    onUpdate: ({ editor: ed }) => {
      syncPicker(ed);
      pending.current = ed.isEmpty ? '' : ed.getHTML();
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, 250);
    }
  });
  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;

  // Focus + replay buffered keys once the editor is attached to the page
  // (child EditorContent mounts the view before this effect runs).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.focus();
    editor.commands.setTextSelection(editor.state.doc.content.size);
    replayTypeahead(editor);
  }, [editor]);

  // save whatever is pending when the editor closes
  useEffect(() => () => flush(), []);

  return (
    <div className={`note-editor ${className}`} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {showToolbar && editor && <EditorToolbar editor={editor} docked={dockedToolbar} />}
      <EditorContent editor={editor} />
      {editor && picker && (
        <LinkPicker
          editor={editor}
          at={picker}
          handle={pickerApi}
          onClose={() => {
            pickerRef.current = null;
            setPicker(null);
          }}
        />
      )}
    </div>
  );
}
