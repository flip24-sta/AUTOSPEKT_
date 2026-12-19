import { copyFile, mkdir, writeFile } from 'node:fs/promises';

const config = {
  supabaseUrl: process.env.SUPABASE_URL || 'https://zeacldcjtgqrklyzyryk.supabase.co',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InplYWNsZGNqdGdxcmtseXp5cnlrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyMTIwNTMsImV4cCI6MjExMDc4ODA1M30.RUOUAGJFiXbUbXJdrok2moPdxzPCzJ3__F2ZPri4R7s',
  siteUrl: process.env.URL || 'https://autospekt.netlify.app',
};

await writeFile('public-config.js', `window.AUTOSPEKT_CONFIG = ${JSON.stringify(config)};\n`);
console.log(config.supabaseUrl ? 'Supabase public config generated.' : 'No Supabase project configured; app will show setup mode.');

// Only these files go public; migrations, README and the rest of the repository stay private.
await mkdir('dist', { recursive: true });
for (const file of ['index.html', 'app-integrations.js', 'public-config.js', '_headers']) await copyFile(file, `dist/${file}`);
