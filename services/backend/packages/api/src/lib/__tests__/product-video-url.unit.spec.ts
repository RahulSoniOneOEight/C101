import {
  clearProductVideoUrlCache,
  isBlockedIpAddress,
  resolveSafeAddresses,
  validateProductVideoUrl,
  validateRemoteVideoBuffer,
} from "../product-video-url";

function box(type: string, body: Buffer): Buffer {
  const buffer = Buffer.concat([Buffer.from([0, 0, 0, 0]), Buffer.from(type, "ascii"), body]);
  buffer.writeUInt32BE(buffer.length, 0);
  return buffer;
}

function makeMp4(seconds: number, handler = "vide", emptyMdat = false): Buffer {
  const ftypBody = Buffer.alloc(16);
  ftypBody.write("isom", 0, "ascii");
  ftypBody.write("isom", 8, "ascii");
  ftypBody.write("mp42", 12, "ascii");
  const mvhdBody = Buffer.alloc(100);
  mvhdBody.writeUInt32BE(1000, 12);
  mvhdBody.writeUInt32BE(Math.round(seconds * 1000), 16);
  const hdlrBody = Buffer.alloc(24);
  hdlrBody.write(handler, 8, "ascii");
  const stsdHead = Buffer.alloc(8);
  stsdHead.writeUInt32BE(1, 4);
  const stsd = box("stsd", Buffer.concat([stsdHead, box("avc1", Buffer.alloc(8))]));
  const stszBody = Buffer.alloc(12);
  stszBody.writeUInt32BE(1, 8);
  const stcoBody = Buffer.alloc(8);
  stcoBody.writeUInt32BE(1, 4);
  const stbl = box("stbl", Buffer.concat([stsd, box("stsz", stszBody), box("stco", stcoBody)]));
  const mdia = box("mdia", Buffer.concat([box("hdlr", hdlrBody), box("minf", stbl)]));
  const moov = box("moov", Buffer.concat([box("mvhd", mvhdBody), box("trak", mdia)]));
  return Buffer.concat([
    box("ftyp", ftypBody),
    moov,
    box("mdat", emptyMdat ? Buffer.alloc(0) : Buffer.from([1, 2, 3, 4])),
  ]);
}

describe("SSRF-safe product video URL validation", () => {
  beforeEach(() => clearProductVideoUrlCache());

  it("blocks private, loopback, link-local, CGNAT, reserved and mapped addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "2001:db8::1",
      "not-an-ip",
    ]) {
      expect(isBlockedIpAddress(address)).toBe(true);
    }
    for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) {
      expect(isBlockedIpAddress(address)).toBe(false);
    }
  });

  it("rejects mixed public/private DNS answers and accepts public-only answers", async () => {
    await expect(
      resolveSafeAddresses("rebind.example", async () => [
        { address: "8.8.8.8", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ]),
    ).rejects.toThrow(/private or blocked/);
    await expect(
      resolveSafeAddresses("cdn.example", async () => [{ address: "8.8.8.8", family: 4 }]),
    ).resolves.toEqual([{ address: "8.8.8.8", family: 4 }]);
  });

  it("rejects non-http(s), credential-bearing and private-host URLs before any fetch", async () => {
    await expect(validateProductVideoUrl("ftp://example.com/v.mp4")).rejects.toThrow(/http/);
    await expect(
      validateProductVideoUrl("https://user:pass@example.com/v.mp4"),
    ).rejects.toThrow(/credentials/);
    await expect(
      validateProductVideoUrl("http://127.0.0.1/v.mp4", { timeoutMs: 1000 }),
    ).rejects.toThrow(/private or blocked/);
  });

  it("validates downloaded MP4 bytes: track, container, duration and size", () => {
    expect(validateRemoteVideoBuffer(makeMp4(4.5))).toEqual({ durationSeconds: 4.5 });
    expect(() => validateRemoteVideoBuffer(makeMp4(5.3))).toThrow(/5 seconds or shorter/);
    expect(() => validateRemoteVideoBuffer(makeMp4(3, "soun"))).toThrow(
      /does not contain a video track|must contain a video track/,
    );
    expect(() => validateRemoteVideoBuffer(Buffer.from("<html>not a video</html>"))).toThrow(
      /MP4/,
    );
    expect(() => validateRemoteVideoBuffer(Buffer.alloc(0))).toThrow(/empty/);
    expect(() => validateRemoteVideoBuffer(makeMp4(4, "vide", true))).toThrow(
      /video track/,
    );
  });
});
