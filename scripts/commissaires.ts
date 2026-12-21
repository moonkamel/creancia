import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { upsertBailiffs } from '../src/server/repos/bailiffs';

const List = z.array(
  z.object({
    name: z.string().min(1),
    office: z.string().min(1),
    email: z.email(),
    phone: z.string().optional(),
    address: z.string().optional(),
  }),
);

const file = process.argv[2];
if (!file) {
  console.error('Usage : npm run commissaires -- <fichier.json>');
  process.exit(1);
}
const list = List.parse(JSON.parse(readFileSync(file, 'utf8')));
const r = await upsertBailiffs(list);
console.log(`Commissaires de justice : ${r.created} ajouté(s), ${r.updated} mis à jour ou désactivé(s).`);
process.exit(0);
