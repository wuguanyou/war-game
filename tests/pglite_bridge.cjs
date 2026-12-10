// Disposable PostgreSQL engine for Python integration tests. No production access.
const { PGlite } = require('@electric-sql/pglite');
const readline = require('node:readline');
(async () => {
  const db = await PGlite.create();
  console.log(JSON.stringify({ready: true}));
  for await (const line of readline.createInterface({input: process.stdin})) {
    try {
      const {sql, params} = JSON.parse(line);
      const result = await db.query(sql, params);
      console.log(JSON.stringify({rows: result.rows, rowcount: result.affectedRows}));
    } catch (error) {
      console.log(JSON.stringify({error: error.message, sqlstate: error.code}));
    }
  }
  await db.close();
})().catch(error => { console.error(error); process.exitCode = 1; });
