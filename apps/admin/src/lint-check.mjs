import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.join(process.cwd(), 'src');
for (const file of fs.readdirSync(srcDir)) {
  if (!file.endsWith('.ts')) continue;
  const content = fs.readFileSync(path.join(srcDir, file), 'utf8');
  if (content.includes('SUPABASE_SERVICE_ROLE_KEY')) {
    throw new Error(`Admin client source ${file} must never reference SUPABASE_SERVICE_ROLE_KEY.`);
  }
}
console.log('Admin portal security lint ok');
