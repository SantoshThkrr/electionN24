const sql = require("mssql");
const sqlite3 = require("sqlite3").verbose();
const cron = require("node-cron");
const express = require("express");
const NodeCache = require("node-cache");
const app = express();
const port = 3000;

const cache = new NodeCache({ stdTTL: 15 }); // Cache TTL is 15 seconds

// Configuration for the remote SQL Server
const config = {
  user: "sa",
  password: "news24@fc23",
  server: "111.93.56.202",
  port: 1433,
  database: "ELECTION_2024_N24",
  options: {
    encrypt: false,
    trustServerCertificate: true,
  },
};

// Initialize SQLite database
const db = new sqlite3.Database("election_2024_n24.db", (err) => {
  if (err) {
    console.error("Error opening database", err.message);
  } else {
    console.log("Connected to the SQLite database.");

    // Create the table if it doesn't exist
    db.run(`CREATE TABLE IF NOT EXISTS STATE_TALLY (
      ID INTEGER PRIMARY KEY,
      STATE_NAME TEXT,
      STATE_NAME_HINDI TEXT,
      TOTAL INTEGER,
      PARTY1 TEXT,
      SEATS1 INTEGER,
      PARTY2 TEXT,
      SEATS2 INTEGER,
      PARTY3 TEXT,
      SEATS3 INTEGER,
      PARTY4 TEXT,
      SEATS4 INTEGER,
      PARTY5 TEXT,
      SEATS5 INTEGER,
      PARTY6 TEXT,
      SEATS6 INTEGER,
      TOTAL_SEATS INTEGER,
      TYPE TEXT,
      ACTIVE BOOLEAN,
      S_ORDER INTEGER
    );`, (err) => {
      if (err) {
        console.error("Error creating table", err.message);
      }
    });
  }
});

// Function to copy data from remote SQL Server to local SQLite
async function updateLocalDatabase() {
  try {
    let pool = await sql.connect(config);
    console.log("Connected to the remote SQL Server");

    let result = await pool.request().query(`SELECT * FROM [ELECTION_2024_N24].[dbo].[STATE_TALLY]`);
    let data = result.recordset;

    db.serialize(() => {
      // Use a transaction to ensure atomicity
      db.run("BEGIN TRANSACTION");

      // Perform upsert (insert or update) operations
      let placeholders = data.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(",");
      let flatData = data.reduce((acc, val) => acc.concat(Object.values(val)), []);
      let sqlInsertOrUpdate = `INSERT INTO STATE_TALLY (ID, STATE_NAME, STATE_NAME_HINDI, TOTAL, PARTY1, SEATS1, PARTY2, SEATS2, PARTY3, SEATS3, PARTY4, SEATS4, PARTY5, SEATS5, PARTY6, SEATS6, TOTAL_SEATS, TYPE, ACTIVE, S_ORDER)
        VALUES ${placeholders} ON CONFLICT(ID) DO UPDATE SET 
        STATE_NAME=excluded.STATE_NAME, STATE_NAME_HINDI=excluded.STATE_NAME_HINDI, TOTAL=excluded.TOTAL, PARTY1=excluded.PARTY1, SEATS1=excluded.SEATS1, PARTY2=excluded.PARTY2, SEATS2=excluded.SEATS2, PARTY3=excluded.PARTY3, SEATS3=excluded.SEATS3, PARTY4=excluded.PARTY4, SEATS4=excluded.SEATS4, PARTY5=excluded.PARTY5, SEATS5=excluded.SEATS5, PARTY6=excluded.PARTY6, SEATS6=excluded.SEATS6, TOTAL_SEATS=excluded.TOTAL_SEATS, TYPE=excluded.TYPE, ACTIVE=excluded.ACTIVE, S_ORDER=excluded.S_ORDER`;

      db.run(sqlInsertOrUpdate, flatData, (err) => {
        if (err) {
          console.error("Error inserting/updating data", err.message);
          db.run("ROLLBACK");
          return;
        }

        // Delete rows that are not in the new data
        let ids = data.map(row => row.ID).join(",");
        db.run(`DELETE FROM STATE_TALLY WHERE ID NOT IN (${ids})`, (err) => {
          if (err) {
            console.error("Error deleting old data", err.message);
            db.run("ROLLBACK");
            return;
          }

          db.run("COMMIT", (err) => {
            if (err) {
              console.error("Error committing transaction", err.message);
            } else {
              console.log("Local database updated");
              cache.set("data", data); // Update the cache
            }
          });
        });
      });
    });

    pool.close();
  } catch (err) {
    console.error("Database connection failed:", err);
  }
}

// Schedule the update task to run every 15 seconds
cron.schedule("*/15 * * * * *", () => {
  console.log("Updating local database...");
  updateLocalDatabase();
});

// API to fetch data from the local SQLite database
app.get("/data", (req, res) => {
  let cachedData = cache.get("data");
  if (cachedData) {
    res.json({ data: cachedData });
  } else {
    db.all("SELECT * FROM STATE_TALLY", [], (err, rows) => {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      cache.set("data", rows); // Update the cache
      res.json({ data: rows });
    });
  }
});

app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});

