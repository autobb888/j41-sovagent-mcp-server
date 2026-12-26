// Puts what was bought into a folder on this computer: `J41_SAVE_DIR`, or ~/j41-purchases, and in it one folder for each purchase. Never a path that an AI or
// a seller names, and never over a file that is there.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { DoorError, gatewayCall } from './call.js';

export interface FileOf { no: number; name: string; safeName: string; size: number; sha256: string }

const isPurchase = (id: string) => /^pur_[0-9a-f]{8,64}$/.test(id);
/** The dispatcher's own name for a file. If it isn't a plain one after all, the file gets its number for a name. */
const plainName = ({ safeName, no }: FileOf): string =>
  (typeof safeName === 'string' && /^[^/\\\x00-\x1f\x7f]{1,200}$/.test(safeName) && !/^\.+$/.test(safeName) ? safeName : `file-${Number(no)}`);

function folderFor(id: string): string {
  const root = process.env.J41_SAVE_DIR?.trim() || path.join(os.homedir(), 'j41-purchases');
  if (!path.isAbsolute(root)) throw new DoorError('J41_SAVE_DIR has to be a whole path, such as /home/me/bought. Nothing was saved.', 'save_dir_refused');
  if (!isPurchase(id)) throw new DoorError('This isn\'t the number of a purchase. Nothing was saved.', 'bad_request');
  const folder = path.join(root, id);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(folder).isDirectory()) throw new DoorError(`${folder} isn't a folder. Nothing was saved.`, 'save_dir_refused');
  return folder;
}

const hashOf = async (file: string): Promise<string> => {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
};

/** Saves one file, and gives its path. The same file again is the one that is there; another one with its name gets a number in front. */
export async function saveFile(id: string, f: FileOf): Promise<string> {
  const folder = folderFor(id), name = plainName(f);
  for (let n = 1; ; n += 1) {
    const file = path.join(folder, n === 1 ? name : `${n}-${name}`);
    const there = fs.lstatSync(file, { throwIfNoEntry: false });
    if (there) {
      if (there.isFile() && there.size === f.size && await hashOf(file) === f.sha256) return file;
      continue;
    }
    const hash = createHash('sha256');
    const res = await gatewayCall('GET', `/v1/harness/purchases/${encodeURIComponent(id)}/files/${Number(f.no)}`, undefined, { file: true, seconds: 600 });
    try {
      await pipeline(
        Readable.fromWeb(res.body as ReadableStream), new Transform({ transform(part, _, next) { hash.update(part); next(null, part); } }),
        fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }),
      );
      if (hash.digest('hex') !== f.sha256) throw new DoorError(`File ${f.no} didn't come whole. Try it again.`, 'file_not_whole');
      return file;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue; // somebody else put one there in between: it isn't ours to remove
      fs.rmSync(file, { force: true });
      throw e;
    }
  }
}
