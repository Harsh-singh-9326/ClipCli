import { useEffect } from 'react';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

export interface UseClipboardPasteOptions {
  enabled?: boolean;
  onImagePasted: (file: File) => void;
  onNonImagePasted?: () => void;
}

/**
 * Listens globally for Ctrl+V / Cmd+V clipboard paste events containing images,
 * while strictly preserving normal text-paste inside text inputs and textareas.
 */
export function useClipboardPaste({
  enabled = true,
  onImagePasted,
  onNonImagePasted,
}: UseClipboardPasteOptions) {
  useEffect(() => {
    if (!enabled) return;

    const handlePaste = (event: ClipboardEvent) => {
      // Preserve normal text-paste behavior whenever user is interacting with a text field
      if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
        return;
      }

      const clipboard = event.clipboardData;
      if (!clipboard) return;

      let imageFile: File | null = null;

      if (clipboard.items) {
        for (let i = 0; i < clipboard.items.length; i += 1) {
          const item = clipboard.items[i];
          if (item && item.kind === 'file' && item.type.startsWith('image/')) {
            const candidate = item.getAsFile();
            if (candidate) {
              imageFile = candidate;
              break;
            }
          }
        }
      }

      if (!imageFile && clipboard.files && clipboard.files.length > 0) {
        for (let i = 0; i < clipboard.files.length; i += 1) {
          const file = clipboard.files[i];
          if (file && file.type.startsWith('image/')) {
            imageFile = file;
            break;
          }
        }
      }

      if (imageFile) {
        event.preventDefault();
        // Give unnamed clipboard blobs a clean default filename
        const namedFile =
          imageFile.name && imageFile.name !== 'image.png'
            ? imageFile
            : new File(
                [imageFile],
                `screenshot-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${
                  imageFile.type === 'image/jpeg'
                    ? 'jpg'
                    : imageFile.type === 'image/webp'
                      ? 'webp'
                      : 'png'
                }`,
                { type: imageFile.type || 'image/png' },
              );
        onImagePasted(namedFile);
      } else if (
        clipboard.files?.length ||
        Array.from(clipboard.items ?? []).some((i) => i.kind === 'file')
      ) {
        event.preventDefault();
        onNonImagePasted?.();
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [enabled, onImagePasted, onNonImagePasted]);
}
