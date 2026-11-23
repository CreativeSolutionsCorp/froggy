import struct, zlib

# PNG signature
sig = b'\x89PNG\r\n\x1a\n'

# IHDR chunk for 768x768 image (square)
width = 768
height = 768
data = struct.pack('>IIBBBB', width, height, 8, 2, 0, 0)
crc = zlib.crc32(b'IHDR' + data) & 0xffffffff
ihdr = b'\x00\x00\x00\x04IHDR' + data + struct.pack('>I', crc)

# Create a simple solid color PNG - Market Coach primary color #071B64 (RGB 7, 27, 100)
target_rgb = bytes([7, 27, 100, 255])

# Build RGBA pixel data for 768x768
pixel_data = bytearray()
for y in range(height):
    for x in range(width):
        pixel_data.extend(target_rgb)

# Add filter byte (0) at the start of each row, then RGBA data
rows = bytearray()
for y in range(height):
    row = bytearray([0])  # filter byte
    row.extend(pixel_data[y * width * 4 : (y + 1) * width * 4])
    rows.extend(row)

raw = bytes(rows)
compressed = zlib.compress(raw)
crc = zlib.crc32(b'IDAT' + compressed) & 0xffffffff
idat = struct.pack('>I', len(compressed)) + b'IDAT' + compressed + struct.pack('>I', crc)

# IEND chunk
crc = zlib.crc32(b'IEND') & 0xffffffff
iend = struct.pack('>I', 0) + b'IEND' + struct.pack('>I', crc)

# Write PNG file
with open('assets/icon.png', 'wb') as f:
    f.write(sig + ihdr + idat + iend)

print('Created 768x768 PNG icon successfully')