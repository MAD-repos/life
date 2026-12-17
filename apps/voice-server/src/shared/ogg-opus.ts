// Ogg Opus (RFC 7845) header and duration parsing without decoding, shared across voice stages.

const OGG_CAPTURE = 0x4f_67_67_53; // "OggS"
const OPUS_HEAD = "OpusHead";
const PAGE_HEADER_BYTES = 27;

// One whole Ogg page at `offset`: its granule position, lacing values and body range, or null.
function readPage(view: DataView, offset: number) {
  const lacingStart = offset + PAGE_HEADER_BYTES;
  if (lacingStart > view.byteLength || view.getUint32(offset) !== OGG_CAPTURE) {
    return null;
  }
  const start = lacingStart + view.getUint8(offset + 26);
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  const lacing = bytes.subarray(lacingStart, start);
  const end = start + lacing.reduce((sum, size) => sum + size, 0);
  return end > view.byteLength
    ? null
    : { end, granule: view.getBigInt64(offset + 6, true), lacing, start };
}

// An Ogg Opus file's packets after its two headers, its pre-skip and its length in 48 kHz
// samples (the last page's granule position minus the pre-skip). Null unless the bytes are whole
// Ogg pages that open with an OpusHead.
// ponytail: one logical stream assumed and page CRCs unchecked (the audio hash already guards
// transit); chained streams would need per-serial bookkeeping.
export function readOggOpus(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const packets: Uint8Array[] = [];
  let open: number[] = [];
  let granule = 0n;
  let offset = 0;
  for (let page = readPage(view, 0); page; page = readPage(view, offset)) {
    let at = page.start;
    for (const size of page.lacing) {
      open.push(...bytes.subarray(at, at + size));
      at += size;
      // A packet ends on a lacing value under 255; it may go on in the next page.
      if (!(size < 255)) {
        continue;
      }
      packets.push(new Uint8Array(open));
      open = [];
    }
    // -1 marks a page on which no packet ends.
    granule = page.granule >= 0n ? page.granule : granule;
    offset = page.end;
  }
  const [head] = packets;
  if (
    offset !== bytes.length ||
    !head ||
    head.length < 19 ||
    new TextDecoder().decode(head.subarray(0, 8)) !== OPUS_HEAD
  ) {
    return null;
  }
  const preSkip = new DataView(head.buffer).getUint16(10, true);
  return {
    audio: packets.slice(2),
    head,
    preSkip,
    samples: Number(granule) - preSkip,
  };
}

// Seconds of an Ogg Opus file, or null when it isn't one or holds no audio.
export function oggOpusSeconds(bytes: Uint8Array): number | null {
  const file = readOggOpus(bytes);
  return file && file.samples > 0 ? file.samples / 48_000 : null;
}
