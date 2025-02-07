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
  database: "DELHI_ELEC_2025",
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

    // Create the table with the new structure
    db.run(`CREATE TABLE IF NOT EXISTS STATE_TALLY (
      S_ID INTEGER PRIMARY KEY,
      P1 TEXT,
      S1 INTEGER,
      P2 TEXT,
      S2 INTEGER,
      P3 TEXT,
      S3 INTEGER,
      P4 TEXT,
      S4 INTEGER,
      P5 TEXT,
      S5 INTEGER,
      P6 TEXT,
      S6 INTEGER,
      TOTAL_SEATS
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

    let result = await pool.request().query(`
      SELECT TOP (1000) [S_ID], [P1], [S1], [P2], [S2], [P3], [S3], [P4], [S4], 
      [P5], [S5], [P6], [S6], [TOTAL_SEATS]
      FROM [DELHI_ELEC_2025].[dbo].[tbl_SMAST]
    `);
    let data = result.recordset;

    db.serialize(() => {
      db.run("BEGIN TRANSACTION");

      // Perform upsert (insert or update) operations
      let placeholders = data.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(",");
      let flatData = data.reduce((acc, val) => acc.concat(Object.values(val)), []);
      let sqlInsertOrUpdate = `INSERT INTO STATE_TALLY (S_ID, P1, S1, P2, S2, P3, S3, P4, S4, P5, S5, P6, S6, P7, S7, P8, S8, TOTAL_SEATS)
        VALUES ${placeholders} ON CONFLICT(S_ID) DO UPDATE SET 
        P1=excluded.P1, S1=excluded.S1, P2=excluded.P2, S2=excluded.S2, P3=excluded.P3, S3=excluded.S3, 
        P4=excluded.P4, S4=excluded.S4, P5=excluded.P5, S5=excluded.S5, P6=excluded.P6, S6=excluded.S6,
        TOTAL_SEATS=excluded.TOTAL_SEATS`;

      db.run(sqlInsertOrUpdate, flatData, (err) => {
        if (err) {
          console.error("Error inserting/updating data", err.message);
          db.run("ROLLBACK");
          return;
        }

        // Delete rows that are not in the new data
        let ids = data.map(row => row.S_ID).join(",");
        db.run(`DELETE FROM STATE_TALLY WHERE S_ID NOT IN (${ids})`, (err) => {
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

  const addStateNameEng = (rows) => {
    const getColor = (party) => {
      switch (party) {
        case "BJP":
          return "#F78002";
        case "CONG":
          return "#0A2472";
        case "AAP":
          return "#019AD9";
        default:
          return "#84898B";
      }
    };
    return rows.slice(0,2).map((row, index) => ({
      ...row,
      SNAME_ENG: "DELHI",
      SNAME: "दिल्ली",
      TOTAL: "70",
      TOTAL_SEATS: row.TOTAL_SEATS? row.TOTAL_SEATS : "",
      STATE_MAP: "/assets/images/state/delhi.png",  
      C1: getColor(row.P1),
      C2: getColor(row.P2),
      C3: getColor(row.P3),
      C4: getColor(row.P4),
      C5: getColor(row.P5),
      C6: getColor(row.P6),
    }));
  };

  if (cachedData) {
    // Add SNAME_ENG to cached data before sending the response
    res.json({ data: addStateNameEng(cachedData) });
  } else {
    db.all("SELECT * FROM STATE_TALLY", [], (err, rows) => {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      let processedRows = addStateNameEng(rows);
      cache.set("data", processedRows); // Update the cache with the modified data
      res.json({ data: processedRows });
    });
  }
});

app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});

// sudo systemctl restart news24.service