'use strict';
// Zet songlijst.md (markdowntabel) om naar songs.json
const fs = require('fs');
const path = require('path');

const md = fs.readFileSync(path.join(__dirname, 'songlijst.md'), 'utf8');
const songs = [];
for (const line of md.split('\n')) {
  if (!line.startsWith('| ')) continue;
  const cells = line.split('|').slice(1, -1).map((c) => c.trim());
  if (cells.length < 6 || cells[0] === 'Titel') continue;
  const [title, artist, year, decade, lang, genre] = cells;
  songs.push({ title, artist, year: Number(year), decade, lang, genre });
}
fs.writeFileSync(path.join(__dirname, 'songs.json'), JSON.stringify(songs, null, 1));
console.log(`${songs.length} nummers geschreven naar songs.json`);
