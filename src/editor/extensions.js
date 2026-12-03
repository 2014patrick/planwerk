// Gemeinsame Editor-Erweiterungen (Oberfläche + Tests). Kein React, kein CSS.
import StarterKit from '@tiptap/starter-kit';
import { TaskList } from '@tiptap/extension-task-list';
import { TaskItem } from '@tiptap/extension-task-item';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';

/**
 * Bilder in Notizen verweisen nur auf eine verschlüsselte Datei («blob»).
 * Die Adresse app://planwerk/blob/<Arbeitsbereich>/<ID> wird erst beim
 * Anzeigen gebildet – fremde Bilder aus dem Internet werden nie geladen.
 */
export const BlobImage = Image.extend({
  addOptions() {
    return { ...this.parent?.(), wsId: 'local' };
  },
  addAttributes() {
    return {
      blob: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-blob'),
        renderHTML: () => ({}),
      },
      alt: { default: null },
      title: { default: null },
    };
  },
  parseHTML() {
    // Nur eigene Bilder übernehmen (z. B. beim Kopieren innerhalb von Planwerk)
    return [{ tag: 'img[data-blob]' }];
  },
  renderHTML({ node, HTMLAttributes }) {
    const id = /^[A-Za-z0-9_-]{20,64}$/.test(node.attrs.blob || '') ? node.attrs.blob : '';
    const src = id ? `app://planwerk/blob/${encodeURIComponent(this.options.wsId)}/${id}` : '';
    return ['img', { ...HTMLAttributes, src, 'data-blob': id, loading: 'lazy', draggable: 'false' }];
  },
});

export function editorExtensions({ wsId = 'local' } = {}) {
  return [
    StarterKit.configure({
      // Mit Echtzeit-Bearbeitung übernimmt Yjs das Rückgängigmachen.
      undoRedo: false,
      // Würde beim blossen Öffnen Absätze anhängen – bei mehreren Personen unerwünscht.
      trailingNode: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['http', 'https', 'mailto'] },
      heading: { levels: [1, 2, 3] },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Highlight,
    BlobImage.configure({ wsId }),
  ];
}
