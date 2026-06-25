const fs = require('fs');
let lines = fs.readFileSync('src/pages/TradeTerminal.tsx', 'utf8').split('\n');
for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes('/*')) console.log(i + 1, lines[i].trim());
}
