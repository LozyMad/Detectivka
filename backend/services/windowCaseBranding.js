'use strict';

// The public case keeps the same product and scenario IDs when its branding changes.
async function applyWindowCaseBranding(transaction) {
  const title = 'Свидетель';
  const cover = '/assets/home/window-case-demo.webp?v=20261218-witness';
  await transaction(async query => {
    await query(
      "UPDATE player_products SET title=$1, cover=$2, difficulty=1 WHERE id='window-case' AND (title<>$1 OR cover<>$2 OR difficulty<>1)",
      [title, cover]
    );
    await query(
      "UPDATE scenarios SET name=$1 WHERE id=(SELECT scenario_id FROM player_products WHERE id='window-case') AND name<>$1",
      [title]
    );
  });
}

module.exports = { applyWindowCaseBranding };
