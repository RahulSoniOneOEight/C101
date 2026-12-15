import {
  MAX_PRODUCT_VIDEO_BYTES,
  detectVideoMime,
  hasPlayableVideoTrack,
  parseMp4DurationSeconds,
  validateProductVideo,
} from "../product-image-upload";

function box(type: string, body: Buffer): Buffer {
  const buffer = Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.from(type, "ascii"), body]);
  buffer.writeUInt32BE(buffer.length, 0);
  return buffer;
}

/** Builds a minimal MP4: ftyp + moov{mvhd, trak{vide}} boxes for sniffing/duration tests. */
function makeMp4(
  seconds: number,
  options: {
    brand?: string;
    version?: 0 | 1;
    timescale?: number;
    handler?: string | null;
  } = {},
) {
  const brand = options.brand ?? "isom";
  const ftypBody = Buffer.alloc(16);
  ftypBody.write(brand, 0, "ascii"); // major brand
  ftypBody.writeUInt32BE(512, 4); // minor version
  ftypBody.write("isom", 8, "ascii");
  ftypBody.write("mp42", 12, "ascii");
  const ftyp = box("ftyp", ftypBody);

  const version = options.version ?? 0;
  const timescale = options.timescale ?? 1000;
  const mvhdBody = Buffer.alloc(version === 1 ? 108 : 100);
  mvhdBody.writeUInt8(version, 0);
  if (version === 1) {
    mvhdBody.writeUInt32BE(timescale, 20);
    mvhdBody.writeBigUInt64BE(BigInt(Math.round(seconds * timescale)), 24);
  } else {
    mvhdBody.writeUInt32BE(timescale, 12);
    mvhdBody.writeUInt32BE(Math.round(seconds * timescale), 16);
  }
  const mvhd = box("mvhd", mvhdBody);

  const handler = options.handler === undefined ? "vide" : options.handler;
  const children = [mvhd];
  if (handler !== null) {
    const hdlrBody = Buffer.alloc(24);
    hdlrBody.write(handler, 8, "ascii");
    children.push(box("trak", box("mdia", box("hdlr", hdlrBody))));
  }
  const moov = box("moov", Buffer.concat(children));
  const mdat = box("mdat", Buffer.alloc(0));
  return Buffer.concat([ftyp, moov, mdat]);
}

describe("product video upload validation", () => {
  it("sniffs MP4 and rejects AVIF/other containers", () => {
    expect(detectVideoMime(makeMp4(3))).toBe("video/mp4");
    const avif = Buffer.from(makeMp4(3));
    avif.write("avif", 8, "ascii");
    avif.write("avif", 24, "ascii");
    avif.write("avif", 28, "ascii");
    expect(detectVideoMime(avif)).toBeNull();
    expect(detectVideoMime(Buffer.from("not a video file at all"))).toBeNull();
  });

  it("parses duration from mvhd version 0 and 1", () => {
    expect(parseMp4DurationSeconds(makeMp4(5))).toBeCloseTo(5, 3);
    expect(parseMp4DurationSeconds(makeMp4(4.5, { version: 1, timescale: 90000 }))).toBeCloseTo(4.5, 3);
    expect(parseMp4DurationSeconds(Buffer.from("garbage"))).toBeNull();
  });

  it("accepts a 5 second MP4 and returns a sanitized .mp4 payload", () => {
    const video = validateProductVideo({
      name: "My Product Clip.mp4",
      type: "video/mp4",
      content: makeMp4(5).toString("base64"),
    });
    expect(video.mimeType).toBe("video/mp4");
    expect(video.filename).toMatch(/^my-product-clip-\d+-[a-z0-9]+\.mp4$/);
    expect(video.durationSeconds).toBeCloseTo(5, 3);
    expect(Buffer.from(video.content, "base64").subarray(4, 8).toString("ascii")).toBe("ftyp");
  });

  it("rejects MP4 files without a video track", () => {
    const noTrack = makeMp4(3, { handler: null });
    const audioOnly = makeMp4(3, { handler: "soun" });
    expect(hasPlayableVideoTrack(noTrack)).toBe(false);
    expect(hasPlayableVideoTrack(audioOnly)).toBe(false);
    expect(hasPlayableVideoTrack(makeMp4(3))).toBe(true);
    for (const content of [noTrack, audioOnly]) {
      expect(() =>
        validateProductVideo({
          name: "clip.mp4",
          type: "video/mp4",
          content: content.toString("base64"),
        }),
      ).toThrow(/does not contain a video track/);
    }
  });

  it("rejects videos longer than 5.2 seconds", () => {
    expect(() =>
      validateProductVideo({
        name: "long.mp4",
        type: "video/mp4",
        content: makeMp4(5.3).toString("base64"),
      }),
    ).toThrow(/5 seconds or shorter/);
  });

  it("rejects wrong type, extension and oversized payloads", () => {
    expect(() =>
      validateProductVideo({
        name: "clip.mp4",
        type: "video/webm",
        content: makeMp4(3).toString("base64"),
      }),
    ).toThrow();
    expect(() =>
      validateProductVideo({
        name: "clip.webm",
        type: "video/mp4",
        content: makeMp4(3).toString("base64"),
      }),
    ).toThrow(/extension/i);
    expect(() =>
      validateProductVideo({
        name: "clip.mp4",
        type: "video/mp4",
        content: Buffer.concat([makeMp4(3), Buffer.alloc(MAX_PRODUCT_VIDEO_BYTES)]).toString(
          "base64",
        ),
      }),
    ).toThrow(/15 MB or smaller/);
  });
});
