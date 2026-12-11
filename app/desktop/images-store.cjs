'use strict';
/**
 * 本机的 images/ 文件夹（Electron 版）。Tauri 版在 src-tauri/src/images.rs，做同样的事、同样的规则。
 *
 * 从链接导入的文章，图片存在这里，正文里写 images/xxx.jpg。默认放在应用数据目录下，
 * 可以在设置里换到别的文件夹（比如网盘同步目录）；换的位置记在 images-dir.json。
 *
 * 页面只能按文件名读写这一个文件夹：文件名不能带路径分隔符、不能是 . 开头、只能是图片扩展名。
 */
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp' };
const MAX_BYTES = 40 * 1024 * 1024;

/** 合法的图片文件名，否则抛错 */
function checkName(name) {
  const value = String(name ?? '');
  if (!value || value.length > 120 || value.startsWith('.') || /[\\/:*?"<>|\x00-\x1f]/.test(value) || !IMAGE_EXT.test(value)) {
    throw new Error(`图片文件名不合法：${value.slice(0, 60)}`);
  }
  return value;
}

/** 同名文件已存在时加 -2、-3… */
function uniqueName(name, exists) {
  if (!exists(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = name.slice(0, dot);
  const ext = name.slice(dot);
  for (let n = 2; n < 10000; n++) {
    const candidate = `${stem}-${n}${ext}`;
    if (!exists(candidate)) return candidate;
  }
  throw new Error('images 文件夹里同名的图片太多了。');
}

function createImageStore({ fs, path, dataDir }) {
  const defaultDir = path.join(dataDir, 'images');
  const configFile = path.join(dataDir, 'images-dir.json');

  function customDir() {
    try {
      const saved = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      return typeof saved?.dir === 'string' && saved.dir ? saved.dir : '';
    } catch {
      return '';
    }
  }
  const dir = () => customDir() || defaultDir;
  const ensure = () => { fs.mkdirSync(dir(), { recursive: true }); return dir(); };

  return {
    dir,
    info: () => ({ dir: dir(), custom: Boolean(customDir()) }),
    list() {
      try {
        return fs.readdirSync(dir(), { withFileTypes: true }).filter((entry) => entry.isFile() && IMAGE_EXT.test(entry.name)).map((entry) => entry.name);
      } catch {
        return [];
      }
    },
    /** 写一张图，返回实际用的文件名（重名时改过） */
    write(name, bytes) {
      const safe = checkName(name);
      if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error('图片数据是空的。');
      if (bytes.length > MAX_BYTES) throw new Error('图片太大了。');
      const folder = ensure();
      const final = uniqueName(safe, (candidate) => fs.existsSync(path.join(folder, candidate)));
      fs.writeFileSync(path.join(folder, final), bytes, { flag: 'wx' });
      return final;
    },
    read(name) {
      const safe = checkName(name);
      let bytes;
      try {
        bytes = fs.readFileSync(path.join(dir(), safe));
      } catch {
        throw new Error(`images 文件夹里找不到 ${safe}`);
      }
      const ext = safe.slice(safe.lastIndexOf('.') + 1).toLowerCase();
      return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), mime: MIME[ext] || 'application/octet-stream' };
    },
    setDir(folder) {
      if (!folder || !path.isAbsolute(folder)) throw new Error('请选择一个文件夹。');
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(configFile, JSON.stringify({ dir: folder }));
      return { dir: folder, custom: true };
    },
    resetDir() {
      fs.rmSync(configFile, { force: true });
      return { dir: defaultDir, custom: false };
    },
  };
}

module.exports = { createImageStore, checkName, uniqueName };
