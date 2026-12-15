import { writeFileSync } from 'node:fs';
import gifenc from 'gifenc';
import { PNG } from 'pngjs';

// gifenc ships CommonJS only, so its functions come from the default export.
const { GIFEncoder, quantize, applyPalette } = gifenc;

export interface Frame {
  png: Buffer;
  /** How long the frame stays on screen, in milliseconds. */
  holdMs: number;
}

/** Encodes PNG screenshots (all the same size) into a looping GIF, one palette per frame. */
export function writeGif(path: string, frames: Frame[]): void {
  const gif = GIFEncoder();
  for (const frame of frames) {
    const { data, width, height } = PNG.sync.read(frame.png);
    const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const palette = quantize(rgba, 256);
    gif.writeFrame(applyPalette(rgba, palette), width, height, {
      palette,
      delay: frame.holdMs,
    });
  }
  gif.finish();
  writeFileSync(path, gif.bytes());
}
