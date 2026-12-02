// Turns a file the person picked (a phone photo or a PDF) into an attachment
// for the case. Photos are scaled down to MAX_SIDE pixels and re-saved as
// JPEG, which keeps a case with several documents small enough to send on
// WhatsApp and drops the photo's location and camera data. Nothing leaves the
// device here.

import { makeAttachment, MAX_ATTACHMENT_BYTES } from './case.js';

const MAX_SIDE = 1600;
const QUALITY = 0.78;

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function shrinkPhoto(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This photo could not be read. Try taking it again, or send a screenshot of it.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // a transparent PNG becomes white, not black, as JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  if (!blob) throw new Error('This photo could not be prepared. Please try again.');
  return readAsDataUrl(blob);
}

export async function fileToAttachment(file, docId) {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('This PDF is larger than 4 MB. A photo of the page works too.');
    return makeAttachment({ docId, type: 'application/pdf', dataUrl: await readAsDataUrl(file) });
  }
  if (!file.type.startsWith('image/')) throw new Error('Please choose a photo or a PDF.');
  return makeAttachment({ docId, type: 'image/jpeg', dataUrl: await shrinkPhoto(file) });
}

// An object URL for showing or opening an attachment. Built from the checked
// bytes with the checked type, never from the case file's text directly.
export function attachmentUrl(a, bytesOf) {
  return URL.createObjectURL(new Blob([bytesOf(a.dataUrl)], { type: a.type }));
}

export const sizeLabel = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
