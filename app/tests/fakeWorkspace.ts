/**
 * 测试用的「桌面端工作区」：内存里的文件系统，规则照 src-tauri/src/workspace.rs
 * （重名加「 2」、改名 / 挪动撞名报错、写回比对修改时间、删除进回收站）。
 */
import type { WorkspaceBridge, WorkspaceData, WriteResult } from '../src/features/workspace/workspaceModel';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
const ok = <T,>(data: T): Promise<Result<T>> => Promise.resolve({ ok: true, data });
const fail = <T,>(error: string): Promise<Result<T>> => Promise.resolve({ ok: false, error });

export class FakeDisk {
  files = new Map<string, { content: string; mtime: number }>();
  dirs = new Set<string>();
  data = new Map<string, string>();
  trashed: string[] = [];
  legacyImages = 0;
  clock = 1_000;
  onChange: ((paths: string[]) => void) | null = null;

  tick() { this.clock += 1000; return this.clock; }
  /** 外部程序改文件 */
  externalWrite(path: string, content: string) {
    this.files.set(path, { content, mtime: this.tick() });
    this.onChange?.([path]);
  }

  private parentExists(path: string) {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    return !parent || this.dirs.has(parent);
  }
  private ensureParents(path: string) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) this.dirs.add(parts.slice(0, i).join('/'));
  }
  private exists(path: string) { return this.files.has(path) || this.dirs.has(path); }
  private unique(parent: string, name: string) {
    const join = (n: string) => (parent ? `${parent}/${n}` : n);
    if (!this.exists(join(name))) return join(name);
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let n = 2; ; n++) if (!this.exists(join(`${stem} ${n}${ext}`))) return join(`${stem} ${n}${ext}`);
  }
  private renameTree(from: string, to: string) {
    for (const [path, file] of [...this.files]) {
      if (path === from || path.startsWith(`${from}/`)) { this.files.delete(path); this.files.set(to + path.slice(from.length), file); }
    }
    for (const dir of [...this.dirs]) {
      if (dir === from || dir.startsWith(`${from}/`)) { this.dirs.delete(dir); this.dirs.add(to + dir.slice(from.length)); }
    }
  }

  snapshot(): WorkspaceData {
    return {
      files: [...this.files].map(([path, file]) => ({ path, content: file.content, updatedAt: file.mtime })).sort((a, b) => b.updatedAt - a.updatedAt),
      dirs: [...this.dirs].sort(),
    };
  }

  bridge(): WorkspaceBridge {
    return {
      recall: () => ok(null),
      pick: () => ok('/ws'),
      open: () => ok(this.snapshot()),
      load: () => ok(this.snapshot()),
      read: (_dir, path) => (this.files.has(path) ? ok({ path, content: this.files.get(path)!.content, updatedAt: this.files.get(path)!.mtime }) : fail('找不到')),
      write: (_dir, path, content, base): Promise<Result<WriteResult>> => {
        const file = this.files.get(path);
        if (file && base !== null && Math.abs(file.mtime - base) > 1) return ok({ kind: 'conflict', diskContent: file.content, diskUpdatedAt: file.mtime });
        const mtime = this.tick();
        this.files.set(path, { content, mtime });
        return ok({ kind: 'ok', updatedAt: mtime });
      },
      create: (_dir, parent, name, content) => {
        const fileName = /\.(md|markdown|txt)$/i.test(name) ? name : `${name}.md`;
        const path = this.unique(parent, fileName);
        this.ensureParents(path);
        const mtime = this.tick();
        this.files.set(path, { content, mtime });
        return ok({ path, updatedAt: mtime });
      },
      mkdir: (_dir, parent, name) => { const path = this.unique(parent, name); this.ensureParents(path); this.dirs.add(path); return ok(path); },
      rename: (_dir, path, name) => {
        const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        const target = parent ? `${parent}/${name}` : name;
        if (target === path) return ok(path);
        if (this.exists(target)) return fail(`这个文件夹里已经有「${name}」了`);
        this.renameTree(path, target);
        return ok(target);
      },
      move: (_dir, path, toParent) => {
        if (toParent === path || toParent.startsWith(`${path}/`)) return fail('不能把文件夹挪进它自己里面');
        if (!this.parentExists(`${toParent}/x`) && toParent) return fail('找不到目标文件夹');
        const target = toParent ? `${toParent}/${path.slice(path.lastIndexOf('/') + 1)}` : path.slice(path.lastIndexOf('/') + 1);
        if (target === path) return ok(path);
        if (this.exists(target)) return fail('目标文件夹里已经有同名的了');
        this.renameTree(path, target);
        return ok(target);
      },
      trash: (_dir, path) => {
        this.trashed.push(path);
        for (const file of [...this.files.keys()]) if (file === path || file.startsWith(`${path}/`)) this.files.delete(file);
        for (const dir of [...this.dirs]) if (dir === path || dir.startsWith(`${path}/`)) this.dirs.delete(dir);
        return ok(true);
      },
      reveal: () => ok(undefined),
      watch: (_dir, onChange) => { this.onChange = onChange; return ok(undefined); },
      dataRead: (_dir, key) => ok(this.data.get(key) ?? null),
      dataWrite: (_dir, key, json) => { this.data.set(key, json); return ok(undefined); },
      migrateImages: () => ok(this.legacyImages),
    };
  }
}
