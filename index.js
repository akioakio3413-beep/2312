const express = require("express");
const line = require("@line/bot-sdk");
const sqlite3 = require("sqlite3").verbose();
const cron = require("node-cron");

const config = {
  channelAccessToken: process.env.CHANNEL_ACCESS_TOKEN,
  channelSecret: process.env.CHANNEL_SECRET
};

const client = new line.Client(config);
const app = express();

// ===== DB =====
const db = new sqlite3.Database("./tasks.db");

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId TEXT,
      title TEXT,
      dueDate TEXT,
      completed INTEGER DEFAULT 0,
      createdAt TEXT
    )
  `);
});

// ===== Webhook =====
app.post("/webhook", line.middleware(config), async (req, res) => {
  const event = req.body.events[0];
  if (!event || event.type !== "message") return res.sendStatus(200);

  const userId = event.source.userId;
  const text = event.message.text.trim();
  const parts = text.split(/\s+/);

  // ===== タスク一覧 =====
  if (text === "タスク") {
    return sendTaskList(userId, event, res);
  }

  // ===== タスク追加 =====
  if (parts[0] === "追加" && parts.length >= 3) {
    return addTask(userId, parts[1], parts[2], event, res);
  }

  // ===== タスク完了 =====
  if (parts[0] === "完了" && parts.length === 2) {
    return completeTask(userId, parts[1], event, res);
  }

  await reply(event, `使い方：
追加 タスク名 1月4日
タスク
完了 1`);
  res.sendStatus(200);
});

// ===== タスク追加 =====
function addTask(userId, title, dateText, event, res) {
  const match = dateText.match(/(\d+)月(\d+)日/);
  if (!match) {
    reply(event, "日付は「1月4日」の形式で入力してください");
    return res.sendStatus(200);
  }

  const year = new Date().getFullYear();
  const month = match[1].padStart(2, "0");
  const day = match[2].padStart(2, "0");
  const dueDate = `${year}-${month}-${day}`;

  db.run(
    `INSERT INTO tasks (userId, title, dueDate, createdAt)
     VALUES (?, ?, ?, ?)`,
    [userId, title, dueDate, new Date().toISOString()]
  );

  reply(event, `✅ 追加しました\n${title}（期限: ${dateText}）`);
  res.sendStatus(200);
}

// ===== タスク一覧 =====
function sendTaskList(userId, event, res) {
  db.all(
    `SELECT id, title, dueDate FROM tasks
     WHERE userId = ? AND completed = 0
     ORDER BY dueDate`,
    [userId],
    async (err, rows) => {
      if (rows.length === 0) {
        await reply(event, "未完了のタスクはありません");
        return res.sendStatus(200);
      }

      let msg = "📋 未完了タスク\n";
      rows.forEach((r, i) => {
        msg += `${i + 1}. ${r.title}（${r.dueDate}）\n`;
      });

      await reply(event, msg);
      res.sendStatus(200);
    }
  );
}

// ===== タスク完了 =====
function completeTask(userId, index, event, res) {
  db.all(
    `SELECT id FROM tasks
     WHERE userId = ? AND completed = 0
     ORDER BY dueDate`,
    [userId],
    async (err, rows) => {
      const task = rows[index - 1];
      if (!task) {
        await reply(event, "番号が正しくありません");
        return res.sendStatus(200);
      }

      db.run(`UPDATE tasks SET completed = 1 WHERE id = ?`, [task.id]);
      await reply(event, "✅ タスクを完了しました");
      res.sendStatus(200);
    }
  );
}

// ===== 今日のタスク通知（毎朝9時） =====
cron.schedule("0 9 * * *", () => {
  const today = new Date().toISOString().slice(0, 10);

  db.all(
    `SELECT userId, title FROM tasks
     WHERE dueDate = ? AND completed = 0`,
    [today],
    (err, rows) => {
      const grouped = {};
      rows.forEach(r => {
        if (!grouped[r.userId]) grouped[r.userId] = [];
        grouped[r.userId].push(r.title);
      });

      for (const userId in grouped) {
        const msg =
          "⏰ 今日が期限のタスク\n" +
          grouped[userId].map(t => `・${t}`).join("\n");

        client.pushMessage(userId, {
          type: "text",
          text: msg
        });
      }
    }
  );
});

// ===== reply =====
function reply(event, text) {
  return client.replyMessage(event.replyToken, {
    type: "text",
    text
  });
}

// ===== server =====
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Bot running"));

