// What a file says about itself. Every fixture here is built byte by byte rather than checked in:
// a tag reader is a parser, and a parser is tested by handing it exactly the bytes the spec says —
// including the malformed ones, where the only acceptable answer is "no tags" and never a throw.
import { describe, it, expect } from 'vitest';
import { readAudioTags, readAudioTagsFromBlob } from '../../src/local/tags/readAudioTags';

const ascii = (text: string) => Uint8Array.from([...text].map((character) => character.charCodeAt(0)));
/** MP4 text payloads are UTF-8, and an accent is where a fixture written in bytes gets it wrong. */
const utf8 = (text: string) => new TextEncoder().encode(text);

function concat(...parts: (Uint8Array | string)[]) {
  const chunks = parts.map((part) => (part instanceof Uint8Array ? part : ascii(part)));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

const u32be = (value: number) => Uint8Array.from([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
const u32le = (value: number) => Uint8Array.from([value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255]);
/** ID3's seven-bits-per-byte length. */
const synchsafe = (value: number) =>
  Uint8Array.from([(value >>> 21) & 0x7f, (value >>> 14) & 0x7f, (value >>> 7) & 0x7f, value & 0x7f]);

// ── ID3v2 ────────────────────────────────────────────────────────────────────────────────────────

/** One ID3v2.3 frame: a four-character id, a big-endian size, two flag bytes, then the body. */
function id3Frame(id: string, body: Uint8Array) {
  return concat(id, u32be(body.length), Uint8Array.from([0, 0]), body);
}

/** A text frame: the encoding byte, then the text. */
const id3Text = (id: string, text: string, encoding = 3) => id3Frame(id, concat(Uint8Array.from([encoding]), ascii(text)));

function id3v2(frames: Uint8Array[], { version = 3, padding = 16 } = {}) {
  const body = concat(...frames);
  return concat(
    'ID3',
    Uint8Array.from([version, 0, 0]),
    synchsafe(body.length + padding),
    body,
    new Uint8Array(padding),
  );
}

describe('ID3v2', () => {
  it('reads a title, an artist and an album out of an mp3', async () => {
    const file = concat(
      id3v2([id3Text('TIT2', 'Hologram'), id3Text('TPE1', 'Bedouin'), id3Text('TALB', 'Salt Water')]),
      new Uint8Array(64),
    );
    expect(await readAudioTags(file)).toEqual({
      title: 'Hologram',
      artist: 'Bedouin',
      album: 'Salt Water',
      picture: null,
    });
  });

  it('reads the three encodings a text frame may be written in', async () => {
    const utf16 = concat(Uint8Array.from([1, 0xff, 0xfe]), Uint8Array.from([0x41, 0x00, 0x42, 0x00]));
    const file = id3v2([
      id3Frame('TIT2', utf16),
      id3Text('TPE1', 'Bedouin', 0), // latin-1
      id3Text('TALB', 'Salt Water', 3), // utf-8
    ]);
    const tags = await readAudioTags(file);
    expect(tags.title).toBe('AB');
    expect(tags.artist).toBe('Bedouin');
    expect(tags.album).toBe('Salt Water');
  });

  it('drops the NUL padding a text frame is terminated with', async () => {
    const file = id3v2([id3Frame('TPE1', concat(Uint8Array.from([3]), ascii('Bedouin'), new Uint8Array(5)))]);
    expect((await readAudioTags(file)).artist).toBe('Bedouin');
  });

  it('reads the shorter frame ids of version 2.2', async () => {
    // v2.2 frames: a three-character id and a three-byte size, with no flags.
    const frame = (id: string, text: string) => {
      const body = concat(Uint8Array.from([3]), ascii(text));
      return concat(id, Uint8Array.from([0, 0, body.length]), body);
    };
    const body = concat(frame('TT2', 'Hologram'), frame('TP1', 'Bedouin'));
    const file = concat('ID3', Uint8Array.from([2, 0, 0]), synchsafe(body.length), body);
    const tags = await readAudioTags(file);
    expect(tags.title).toBe('Hologram');
    expect(tags.artist).toBe('Bedouin');
  });

  it('takes the cover only when one was asked for', async () => {
    const cover = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const apic = id3Frame(
      'APIC',
      concat(Uint8Array.from([3]), ascii('image/jpeg'), Uint8Array.from([0]), Uint8Array.from([3]), ascii('front'), Uint8Array.from([0]), cover),
    );
    const file = id3v2([id3Text('TIT2', 'Hologram'), apic]);

    expect((await readAudioTags(file)).picture).toBeNull();
    const withPicture = await readAudioTags(file, { picture: true });
    expect(withPicture.picture!.mimeType).toBe('image/jpeg');
    expect([...withPicture.picture!.bytes]).toEqual([...cover]);
  });

  it('stops at the padding rather than reading it as a frame', async () => {
    const file = id3v2([id3Text('TIT2', 'Hologram')], { padding: 64 });
    expect((await readAudioTags(file)).title).toBe('Hologram');
  });
});

// ── FLAC ─────────────────────────────────────────────────────────────────────────────────────────

function vorbisComments(entries: string[], vendor = 'test') {
  const encoded = entries.map((entry: string) => concat(u32le(ascii(entry).length), ascii(entry)));
  return concat(u32le(vendor.length), vendor, u32le(entries.length), ...encoded);
}

function flac(blocks: { type: number; body: Uint8Array }[]) {
  const parts = blocks.map(({ type, body }, index) => {
    const last = index === blocks.length - 1 ? 0x80 : 0;
    return concat(
      Uint8Array.from([last | type, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255]),
      body,
    );
  });
  return concat('fLaC', ...parts);
}

describe('FLAC', () => {
  it('reads the Vorbis comment block', async () => {
    const file = flac([{ type: 4, body: vorbisComments(['TITLE=Whales', 'ARTIST=Doyeq', 'ALBUM=Blue']) }]);
    expect(await readAudioTags(file)).toEqual({ title: 'Whales', artist: 'Doyeq', album: 'Blue', picture: null });
  });

  it('takes ALBUMARTIST only when there is no ARTIST', async () => {
    const both = flac([{ type: 4, body: vorbisComments(['ARTIST=Doyeq', 'ALBUMARTIST=Various']) }]);
    expect((await readAudioTags(both)).artist).toBe('Doyeq');
    const only = flac([{ type: 4, body: vorbisComments(['ALBUMARTIST=Various']) }]);
    expect((await readAudioTags(only)).artist).toBe('Various');
  });

  it('reads the picture block, on request', async () => {
    const cover = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 9, 9]);
    const picture = concat(
      u32be(3), // front cover
      u32be('image/png'.length),
      'image/png',
      u32be(0), // no description
      u32be(500), u32be(500), u32be(24), u32be(0),
      u32be(cover.length),
      cover,
    );
    const file = flac([
      { type: 4, body: vorbisComments(['TITLE=Whales']) },
      { type: 6, body: picture },
    ]);
    const tags = await readAudioTags(file, { picture: true });
    expect(tags.title).toBe('Whales');
    expect(tags.picture!.mimeType).toBe('image/png');
    expect([...tags.picture!.bytes]).toEqual([...cover]);
  });
});

// ── Ogg ──────────────────────────────────────────────────────────────────────────────────────────

/** One Ogg page carrying `payload`, split into the 255-byte segments the format counts in. */
function oggPage(payload: Uint8Array) {
  const segments = [];
  let left = payload.length;
  while (left >= 255) {
    segments.push(255);
    left -= 255;
  }
  segments.push(left);
  return concat(
    'OggS',
    Uint8Array.from([0, 0]),
    new Uint8Array(8), // granule position
    new Uint8Array(4), // serial
    new Uint8Array(4), // sequence
    new Uint8Array(4), // checksum, which nothing here verifies
    Uint8Array.from([segments.length]),
    Uint8Array.from(segments),
    payload,
  );
}

describe('Ogg', () => {
  it('reads the comment header of a vorbis stream', async () => {
    const file = concat(
      oggPage(concat(Uint8Array.from([1]), 'vorbis', new Uint8Array(22))),
      oggPage(concat(Uint8Array.from([3]), 'vorbis', vorbisComments(['TITLE=North Star', 'ARTIST=Tale Of Us']))),
    );
    const tags = await readAudioTags(file);
    expect(tags.title).toBe('North Star');
    expect(tags.artist).toBe('Tale Of Us');
  });

  it('reads the comment header of an opus stream', async () => {
    const file = concat(
      oggPage(concat('OpusHead', new Uint8Array(11))),
      oggPage(concat('OpusTags', vorbisComments(['TITLE=Raining Again', 'ARTIST=Betoko']))),
    );
    const tags = await readAudioTags(file);
    expect(tags.title).toBe('Raining Again');
    expect(tags.artist).toBe('Betoko');
  });
});

// ── MP4 / M4A ────────────────────────────────────────────────────────────────────────────────────

const atom = (type: string, ...body: (Uint8Array | string)[]) => {
  const inner = concat(...body);
  return concat(u32be(inner.length + 8), type, inner);
};
/** An `ilst` item's value: four bytes saying what kind it is, four reserved, then the payload. */
const dataAtom = (kind: number, body: Uint8Array) => atom('data', u32be(kind), new Uint8Array(4), body);

describe('MP4', () => {
  it('reads the ilst atoms of an m4a', async () => {
    const file = concat(
      atom('ftyp', 'M4A ', new Uint8Array(8)),
      atom(
        'moov',
        atom(
          'udta',
          // `meta` is a full box: version and flags before its children.
          atom(
            'meta',
            new Uint8Array(4),
            atom(
              'ilst',
              atom('©nam', dataAtom(1, utf8('Den Räfta'))),
              atom('©ART', dataAtom(1, utf8('Âme'))),
              atom('©alb', dataAtom(1, ascii('Dream House'))),
            ),
          ),
        ),
      ),
    );
    expect(await readAudioTags(file)).toEqual({
      title: 'Den Räfta',
      artist: 'Âme',
      album: 'Dream House',
      picture: null,
    });
  });

  it('reads a cover from covr, by the kind the data atom declares', async () => {
    const cover = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
    const file = concat(
      atom('ftyp', 'M4A ', new Uint8Array(8)),
      atom('moov', atom('udta', atom('meta', new Uint8Array(4), atom('ilst', atom('covr', dataAtom(14, cover)))))),
    );
    const tags = await readAudioTags(file, { picture: true });
    expect(tags.picture!.mimeType).toBe('image/png');
    expect([...tags.picture!.bytes]).toEqual([...cover]);
  });

  it('walks past an mdat that comes before the moov', async () => {
    const file = concat(
      atom('ftyp', 'M4A ', new Uint8Array(8)),
      atom('mdat', new Uint8Array(2048)),
      atom('moov', atom('udta', atom('meta', new Uint8Array(4), atom('ilst', atom('©nam', dataAtom(1, ascii('Late')))))))
    );
    expect((await readAudioTags(file)).title).toBe('Late');
  });
});

// ── WAV ──────────────────────────────────────────────────────────────────────────────────────────

describe('WAV', () => {
  it('reads a LIST INFO chunk', async () => {
    const item = (type: string, text: string) => {
      const body = concat(ascii(text), Uint8Array.from([0]));
      const padded = body.length % 2 ? concat(body, Uint8Array.from([0])) : body;
      return concat(type, u32le(body.length), padded);
    };
    const info = concat('INFO', item('INAM', 'Take one'), item('IART', 'Bruna'));
    const file = concat('RIFF', u32le(0), 'WAVE', 'LIST', u32le(info.length), info);
    const tags = await readAudioTags(file);
    expect(tags.title).toBe('Take one');
    expect(tags.artist).toBe('Bruna');
  });

  it('reads an ID3 tag carried in a wav chunk', async () => {
    const tag = id3v2([id3Text('TPE1', 'Bruna')], { padding: 0 });
    const file = concat('RIFF', u32le(0), 'WAVE', 'id3 ', u32le(tag.length), tag);
    expect((await readAudioTags(file)).artist).toBe('Bruna');
  });
});

describe('AIFF', () => {
  const comm = concat('COMM', u32be(18), new Uint8Array(18));

  it('reads an ID3 tag carried in an aiff chunk, after the audio', async () => {
    const tag = id3v2([id3Text('TIT2', 'Take one'), id3Text('TPE1', 'Bruna')], { padding: 0 });
    const ssnd = concat('SSND', u32be(16), new Uint8Array(16));
    const file = concat('FORM', u32be(0), 'AIFF', comm, ssnd, 'ID3 ', u32be(tag.length), tag);
    const tags = await readAudioTags(file);
    expect(tags.title).toBe('Take one');
    expect(tags.artist).toBe('Bruna');
  });

  it('falls back to the NAME and AUTH chunks', async () => {
    const file = concat('FORM', u32be(0), 'AIFC', 'NAME', u32be(4), 'Drum', 'AUTH', u32be(5), 'Bruna', Uint8Array.from([0]), comm);
    const tags = await readAudioTags(file);
    expect(tags.title).toBe('Drum');
    expect(tags.artist).toBe('Bruna');
  });
});

// ── Everything that is not a tag ─────────────────────────────────────────────────────────────────

describe('a file with nothing to say', () => {
  it('answers with nulls rather than throwing, whatever it is handed', async () => {
    const empty = { title: null, artist: null, album: null, picture: null };
    expect(await readAudioTags(new Uint8Array(0))).toEqual(empty);
    expect(await readAudioTags(new Uint8Array(64))).toEqual(empty);
    expect(await readAudioTags(concat('RIFF', new Uint8Array(64)))).toEqual(empty);
    expect(await readAudioTags(null)).toEqual(empty);
    expect(await readAudioTags('not a buffer' as unknown as Blob)).toEqual(empty);
  });

  // Every length in every one of these formats is attacker-controlled as far as this is concerned:
  // a file on somebody's disk can say a frame is four gigabytes long inside a file of forty bytes.
  it('survives lengths that run off the end of the file', async () => {
    const runaway = concat('ID3', Uint8Array.from([3, 0, 0]), synchsafe(1 << 20), 'TIT2', u32be(1 << 20), Uint8Array.from([0, 0, 3]), 'x');
    expect((await readAudioTags(runaway)).title).toBeNull();

    const badFlac = concat('fLaC', Uint8Array.from([4, 0xff, 0xff, 0xff]));
    expect((await readAudioTags(badFlac)).title).toBeNull();

    const badAtom = concat(u32be(0xffffff), 'moov', 'ftyp');
    expect((await readAudioTags(badAtom)).title).toBeNull();
  });

  it('reads from a Blob as happily as from a buffer', async () => {
    const file = id3v2([id3Text('TIT2', 'Hologram')]);
    expect((await readAudioTags(new Blob([file]))).title).toBe('Hologram');
  });

  it('says nothing about a webm, which is the honest answer', async () => {
    const file = concat(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3]), new Uint8Array(64));
    expect((await readAudioTags(file)).title).toBeNull();
  });
});

// ── ID3v1, after the audio ───────────────────────────────────────────────────────────────────────

/** The 128 fixed bytes some files still carry at the very end. */
function id3v1({ title = '', artist = '', album = '' } = {}) {
  const tag = new Uint8Array(128);
  tag.set(ascii('TAG'), 0);
  tag.set(ascii(title.slice(0, 30)), 3);
  tag.set(ascii(artist.slice(0, 30)), 33);
  tag.set(ascii(album.slice(0, 30)), 63);
  return tag;
}

describe('the old tag at the end of a file', () => {
  it('is read when the front of the file says nothing', async () => {
    const file = concat(new Uint8Array(2048), id3v1({ title: 'Whales', artist: 'Doyeq' }));
    const tags = await readAudioTagsFromBlob(new Blob([file]));
    expect(tags.title).toBe('Whales');
    expect(tags.artist).toBe('Doyeq');
  });

  it('fills in only what the front left out', async () => {
    const file = concat(id3v2([id3Text('TIT2', 'Hologram')]), new Uint8Array(512), id3v1({ title: 'HOLOGRAM', artist: 'Bedouin' }));
    const tags = await readAudioTagsFromBlob(new Blob([file]));
    // The container's own title wins; the artist it never carried comes from the old tag.
    expect(tags.title).toBe('Hologram');
    expect(tags.artist).toBe('Bedouin');
  });
});

describe('reading a file without reading the file', () => {
  // A real library turned this up: an ID3 tag of nearly four megabytes, with the artist behind a
  // large encapsulated object. Any fixed window small enough to be cheap would have truncated it.
  it('asks the tag how long it is rather than guessing', async () => {
    const filler = id3Frame('GEOB', new Uint8Array(3 * 1024 * 1024));
    const file = concat(id3v2([filler, id3Text('TPE1', 'Doyeq')]), new Uint8Array(1024));
    expect((await readAudioTagsFromBlob(new Blob([file]))).artist).toBe('Doyeq');
  });

  it('reads a little of a file that carries no tag at all', async () => {
    const file = concat(new Uint8Array(4 * 1024 * 1024));
    expect(await readAudioTagsFromBlob(new Blob([file]))).toEqual({ title: null, artist: null, album: null, picture: null });
  });

  // The old tag lives at the end of the FILE. Reading "the last 128 bytes" of a head slice reads
  // audio, and audio that happens to begin with "TAG" would put a title from the middle of the
  // music onto somebody's card — where nothing later could correct it, since only empty fields
  // are filled.
  it('never reads a tail out of the middle of the audio', async () => {
    // A file whose front says nothing, and whose audio contains a convincing fake tail early on.
    const fake = id3v1({ title: 'NOT A TITLE', artist: 'NOT AN ARTIST' });
    const file = concat(new Uint8Array(64), fake, new Uint8Array(8 * 1024 * 1024));
    const tags = await readAudioTagsFromBlob(new Blob([file]));
    expect(tags.title).toBeNull();
    expect(tags.artist).toBeNull();
  });

  it('is not upset by something that is not a file', async () => {
    const empty = { title: null, artist: null, album: null, picture: null };
    expect(await readAudioTagsFromBlob(null)).toEqual(empty);
    expect(await readAudioTagsFromBlob(new Blob([new Uint8Array(4)]))).toEqual(empty);
  });
});
