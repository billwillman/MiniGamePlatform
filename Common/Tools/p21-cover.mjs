import { crc32, deflateSync } from 'node:zlib'
export function cover(id) {
  const blue = id === 'moonhop'
  const u32 = (n) => {
    const bytes = Buffer.alloc(4)
    bytes.writeUInt32BE(n)
    return bytes
  }
  const chunk = (tag, data) => {
    const block = Buffer.concat([Buffer.from(tag), data])
    return Buffer.concat([u32(data.length), block, u32(crc32(block))])
  }
  const side = 384,
    scan = Buffer.alloc(side * (1 + side * 3))
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const r = Math.hypot(x - 192, y - 192),
        w = y / side
      let color = blue ? [15, 25 + 42 * w, 60 + 66 * w] : [38 + w * 204, 26 + w * 81, 79 + w * 53]
      if ((x * 61 + y * 97) % 2939 === 0) color = [236, 242, 235]
      if (id === 'pulse') {
        color = [22, 17, 48]
        if (r < 138 && r > 116) color = [92, 210, 228]
        if (Math.abs(r - 102) < 5 || Math.hypot(x - 192, y - 90) < 12) color = [255, 200, 81]
      } else if (blue) {
        if (r < 76) color = [79, 186, 173]
        if (Math.abs(r - 122) < 2) color = [165, 205, 227]
        if (Math.hypot(x - 282, y - 110) < 33) color = [237, 255, 255]
        if (Math.abs(x - 102) + Math.abs(y - 274) < 23) color = [255, 209, 109]
      } else {
        if (r < 128) color = [255, 176, 121]
        if (y > 254 + Math.sin(Math.floor(x / 28) * 31) * 43) color = [57, 37, 83]
        if (y > 309 + Math.cos(Math.floor(x / 37)) * 26) color = [30, 22, 61]
        if (Math.abs(y - 173) < 2 || Math.hypot(x - 228, y - 173) < 21) color = [255, 244, 222]
        if (Math.abs(Math.hypot(x - 228, y - 173) - 36) < 3) color = [255, 213, 123]
      }
      scan.set(color, y * (side * 3 + 1) + 1 + 3 * x)
    }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(side), u32(side), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(scan)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
