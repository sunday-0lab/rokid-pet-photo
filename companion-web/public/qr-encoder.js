// Minimal zero-dependency ISO/IEC 18004 QR Code Encoder (Byte Mode, Error Correction Level L, Versions 1..10)
(function (global) {
  'use strict';

  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  {
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
  }

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i += 1) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j += 1) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const msg = new Uint8Array(data.length + ecLen);
    msg.set(data);
    for (let i = 0; i < data.length; i += 1) {
      const coef = msg[i];
      if (coef !== 0) {
        for (let j = 1; j < gen.length; j += 1) {
          msg[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return msg.slice(data.length);
  }

  // [version, totalCodewords, ecPerBlock, numBlocks, alignPositions] — EC Level L
  const VERSIONS = [
    null,
    [1, 26, 7, 1, []],
    [2, 44, 10, 1, [6, 18]],
    [3, 70, 15, 1, [6, 22]],
    [4, 100, 20, 1, [6, 26]],
    [5, 134, 26, 1, [6, 30]],
    [6, 172, 18, 2, [6, 34]],
    [7, 196, 20, 2, [6, 22, 38]],
    [8, 242, 24, 2, [6, 24, 42]],
    [9, 292, 30, 2, [6, 26, 46]],
    [10, 346, 18, 4, [6, 28, 50]],
    [11, 404, 20, 4, [6, 30, 54]],
    [12, 466, 24, 4, [6, 32, 58]],
    [13, 532, 26, 4, [6, 34, 62]],
    [14, 581, 30, 4, [6, 26, 46, 66]],
    [15, 655, 22, 6, [6, 26, 48, 70]],
  ];

  function pickVersion(byteLen) {
    for (let v = 1; v < VERSIONS.length; v += 1) {
      const [, total, ecPer, blocks] = VERSIONS[v];
      const dataCap = total - ecPer * blocks;
      const headerBytes = v < 10 ? 2 : 3;
      if (byteLen + headerBytes <= dataCap) return v;
    }
    throw new Error('QR_PAYLOAD_TOO_LONG');
  }

  function buildDataCodewords(bytes, version) {
    const [, total, ecPer, blocks] = VERSIONS[version];
    const dataCap = total - ecPer * blocks;
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, version < 10 ? 8 : 16);
    for (let i = 0; i < bytes.length; i += 1) pushBits(bytes[i], 8);
    // Terminator
    const maxBits = dataCap * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i += 1) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const out = new Uint8Array(dataCap);
    let idx = 0;
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
      out[idx++] = b;
    }
    const pads = [0xec, 0x11];
    let p = 0;
    while (idx < dataCap) out[idx++] = pads[p++ & 1];

    // Split into blocks & compute EC (for V1..10 EC-L all blocks have equal length except V7..10? Wait: check!)
    // Actually V1..5=1 block, V6=2*68, V7=2*78, V8=2*97, V9=2*116, V10=2*68+2*69 -> handle uneven blocks cleanly!
    const shortBlocks = blocks - (dataCap % blocks);
    const shortLen = Math.floor(dataCap / blocks);
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < blocks; b += 1) {
      const len = b < shortBlocks ? shortLen : shortLen + 1;
      const slice = out.slice(offset, offset + len);
      offset += len;
      dataBlocks.push(slice);
      ecBlocks.push(rsRemainder(slice, ecPer));
    }

    const interleaved = [];
    const maxDataLen = shortLen + (dataCap % blocks ? 1 : 0);
    for (let i = 0; i < maxDataLen; i += 1) {
      for (let b = 0; b < blocks; b += 1) {
        if (i < dataBlocks[b].length) interleaved.push(dataBlocks[b][i]);
      }
    }
    for (let i = 0; i < ecPer; i += 1) {
      for (let b = 0; b < blocks; b += 1) interleaved.push(ecBlocks[b][i]);
    }
    return new Uint8Array(interleaved);
  }

  function makeMatrix(text) {
    const bytes = new TextEncoder().encode(String(text || ''));
    const version = pickVersion(bytes.length);
    const size = version * 4 + 17;
    const alignPos = VERSIONS[version][4];
    const grid = Array.from({ length: size }, () => new Int8Array(size)); // 0 empty, 1 dark, -1 light
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setModule = (r, c, dark, fn = true) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      grid[r][c] = dark ? 1 : -1;
      if (fn) isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr += 1) {
        for (let dc = -1; dc <= 7; dc += 1) {
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const dark = inBox && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
          setModule(r0 + dr, c0 + dc, dark, true);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i += 1) {
      setModule(6, i, i % 2 === 0, true);
      setModule(i, 6, i % 2 === 0, true);
    }

    // Alignment patterns (skip only the 3 finder corners; middle row-6/col-6 patterns MUST overwrite timing cells)
    for (const r of alignPos) {
      for (const c of alignPos) {
        if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8)) continue;
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setModule(r + dr, c + dc, dark, true);
          }
        }
      }
    }

    // Reserve format info & dark module
    for (let i = 0; i <= 8; i += 1) {
      if (!isFunc[8][i]) isFunc[8][i] = 1;
      if (!isFunc[i][8]) isFunc[i][8] = 1;
    }
    for (let i = size - 8; i < size; i += 1) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
    setModule(size - 8, 8, true, true);

    // Version info for v >= 7
    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const vBits = (version << 12) | rem;
      for (let i = 0; i < 18; i += 1) {
        const bit = ((vBits >>> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setModule(a, b, bit, true);
        setModule(b, a, bit, true);
      }
    }

    // Place codewords in zigzag + apply Mask 0 ((r + c) % 2 === 0)
    const codewords = buildDataCodewords(bytes, version);
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = ((right + 1) & 2) === 0;
      for (let step = 0; step < size; step += 1) {
        const r = upward ? size - 1 - step : step;
        for (let j = 0; j < 2; j += 1) {
          const c = right - j;
          if (isFunc[r][c]) continue;
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          }
          bitIdx += 1;
          if ((r + c) % 2 === 0) dark = !dark; // Mask 0
          grid[r][c] = dark ? 1 : -1;
        }
      }
    }

    // Format bits for EC Level L (01) + Mask 0 (000) -> data = 0b01000 = 8 -> BCH = 0x77c4
    const fmt = 0x77c4;
    for (let i = 0; i <= 5; i += 1) setModule(8, i, ((fmt >>> (14 - i)) & 1) === 1, true);
    setModule(8, 7, ((fmt >>> 8) & 1) === 1, true);
    setModule(8, 8, ((fmt >>> 7) & 1) === 1, true);
    setModule(7, 8, ((fmt >>> 6) & 1) === 1, true);
    for (let i = 9; i < 15; i += 1) setModule(14 - i, 8, ((fmt >>> (14 - i)) & 1) === 1, true);

    for (let i = 0; i < 8; i += 1) setModule(8, size - 1 - i, ((fmt >>> i) & 1) === 1, true);
    for (let i = 8; i < 15; i += 1) setModule(size - 15 + i, 8, ((fmt >>> i) & 1) === 1, true);

    return { size, grid };
  }

  function renderToCanvas(canvas, text, options = {}) {
    const { size, grid } = makeMatrix(text);
    const quiet = options.quietZone ?? 4;
    const total = size + quiet * 2;
    const minPx = options.minPixels || 320;
    const cell = Math.max(4, Math.ceil(minPx / total));
    const dim = total * cell;
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    ctx.fillStyle = options.light || '#FFFFFF';
    ctx.fillRect(0, 0, dim, dim);
    ctx.fillStyle = options.dark || '#1E1814';
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (grid[r][c] === 1) {
          ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
        }
      }
    }
  }

  global.PetQrEncoder = { makeMatrix, renderToCanvas };
})(window);
