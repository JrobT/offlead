/** The card is 1920 px tall, so a photo is never kept larger than that. */
export const PHOTO_MAX_HEIGHT = 1920;

/**
 * Decodes the user's photo for the card without holding the full-size bitmap
 * (a 48 MP phone photo is about 190 MB decoded). `from-image` honours the EXIF
 * rotation; giving only `resizeHeight` keeps the aspect ratio. Only pixels
 * survive: the EXIF itself (location included) never reaches the card.
 */
export function decodePhoto(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, {
    imageOrientation: 'from-image',
    resizeHeight: PHOTO_MAX_HEIGHT,
    resizeQuality: 'high',
  });
}
