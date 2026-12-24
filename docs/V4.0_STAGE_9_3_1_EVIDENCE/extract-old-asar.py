import json, os, struct, shutil
src = r'G:\lc\AI产出\冷却塔技术平台\客户端\resources\app.asar'
dst = r'D:\_ai_temp\kelde-931\source-audit\oldclient-asar'
shutil.rmtree(dst, ignore_errors=True)
os.makedirs(dst, exist_ok=True)
with open(src, 'rb') as f:
    head = f.read(8)
    header_pickle_size = struct.unpack('<I', head[4:8])[0]
    header_buf = f.read(header_pickle_size)
    json_len = struct.unpack('<I', header_buf[4:8])[0]
    header = json.loads(header_buf[8:8+json_len].decode('utf-8'))
    base = 8 + header_pickle_size
    files = []
    def walk(node, prefix=''):
        for name, child in node.get('files', {}).items():
            rel = f'{prefix}/{name}' if prefix else name
            if 'files' in child:
                walk(child, rel)
            else:
                files.append((rel, child))
    walk(header)
    extracted = 0; unpacked = 0; total = 0
    for rel, meta in files:
        if meta.get('unpacked'):
            unpacked += 1
            continue
        out = os.path.join(dst, *rel.split('/'))
        os.makedirs(os.path.dirname(out), exist_ok=True)
        offset = int(meta.get('offset', 0)); size = int(meta.get('size', 0))
        f.seek(base + offset)
        data = f.read(size)
        if len(data) != size: raise RuntimeError(f'short read {rel}')
        open(out, 'wb').write(data)
        extracted += 1; total += size
print('files_total', len(files), 'extracted', extracted, 'unpacked_skipped', unpacked, 'bytes', total)
outdir = os.path.join(dst, 'out')
for r, d, fs in os.walk(outdir):
    for fn in fs:
        p = os.path.join(r, fn)
        print(os.path.relpath(p, dst), os.path.getsize(p))
