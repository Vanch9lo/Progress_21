const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const initSqlJs = require('sql.js');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = 3000;
const JWT_SECRET = 'school-points-secret-key-2024';
const DB_PATH = path.join(__dirname, 'school.db');

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Database setup
let db;

async function initDatabase() {
  const SQL = await initSqlJs();
  
  // Load existing database or create new one
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }
  
  // Create tables
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('student', 'teacher', 'moderator', 'owner')),
      balance INTEGER DEFAULT 0,
      class TEXT,
      subject TEXT,
      teacher_classes TEXT,
      profile_color TEXT DEFAULT '#667eea',
      profile_badges TEXT DEFAULT '[]',
      title TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  // Create indexes for better performance with 2000+ users
  db.run(`CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_users_class ON users(class)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_users_balance ON users(balance DESC)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)`);
  
  // Add teacher_classes column if it doesn't exist
  try {
    const columns = db.exec("PRAGMA table_info(users)");
    const hasTeacherClasses = columns[0]?.values?.some(col => col[1] === 'teacher_classes');
    if (!hasTeacherClasses) {
      db.run('ALTER TABLE users ADD COLUMN teacher_classes TEXT');
    }
  } catch (e) {
    // Ignore error
  }
  
  db.run(`
    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_user_id INTEGER,
      to_user_id INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      reason TEXT,
      grade INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (from_user_id) REFERENCES users(id),
      FOREIGN KEY (to_user_id) REFERENCES users(id)
    )
  `);
  
  // Create indexes for transactions
  db.run(`CREATE INDEX IF NOT EXISTS idx_transactions_to_user ON transactions(to_user_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_transactions_from_user ON transactions(from_user_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_transactions_created ON transactions(created_at DESC)`);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('immunity', 'bell')),
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      cost INTEGER NOT NULL,
      subject TEXT,
      media_url TEXT,
      media_type TEXT CHECK(media_type IN ('video', 'audio')),
      teacher_id INTEGER,
      processed_by INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      processed_at DATETIME,
      FOREIGN KEY (student_id) REFERENCES users(id),
      FOREIGN KEY (teacher_id) REFERENCES users(id),
      FOREIGN KEY (processed_by) REFERENCES users(id)
    )
  `);
  
  // Create indexes for requests
  db.run(`CREATE INDEX IF NOT EXISTS idx_requests_student ON requests(student_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_requests_teacher ON requests(teacher_id)`);
  
  // Add teacher_id column if it doesn't exist
  try {
    const reqColumns = db.exec("PRAGMA table_info(requests)");
    const hasTeacherId = reqColumns[0]?.values?.some(col => col[1] === 'teacher_id');
    if (!hasTeacherId) {
      db.run('ALTER TABLE requests ADD COLUMN teacher_id INTEGER REFERENCES users(id)');
    }
    const hasSongName = reqColumns[0]?.values?.some(col => col[1] === 'song_name');
    if (!hasSongName) {
      db.run('ALTER TABLE requests ADD COLUMN song_name TEXT');
    }
  } catch (e) {
    // Column already exists
  }
  
  db.run(`
    CREATE TABLE IF NOT EXISTS grade_awards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      teacher_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      grade INTEGER NOT NULL,
      points INTEGER NOT NULL,
      approved_by_bot BOOLEAN DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (teacher_id) REFERENCES users(id),
      FOREIGN KEY (student_id) REFERENCES users(id)
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS badges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      icon TEXT NOT NULL,
      requirement TEXT NOT NULL,
      reward_points INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS user_badges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      badge_id INTEGER NOT NULL,
      earned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (badge_id) REFERENCES badges(id)
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS titles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      icon TEXT DEFAULT '🏆',
      requirement TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS user_titles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title_id INTEGER NOT NULL,
      earned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (title_id) REFERENCES titles(id)
    )
  `);
  
  // Progress Pass tables
  db.run(`
    CREATE TABLE IF NOT EXISTS progress_levels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level INTEGER NOT NULL UNIQUE,
      required_xp INTEGER NOT NULL,
      reward TEXT,
      reward_type TEXT,
      reward_value TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  // Add reward_type and reward_value columns if they don't exist
  try {
    const levelColumns = db.exec("PRAGMA table_info(progress_levels)");
    const colNames = levelColumns[0]?.values?.map(col => col[1]) || [];
    if (!colNames.includes('reward_type')) db.run('ALTER TABLE progress_levels ADD COLUMN reward_type TEXT');
    if (!colNames.includes('reward_value')) db.run('ALTER TABLE progress_levels ADD COLUMN reward_value TEXT');
  } catch (e) {}
  
  // Add claimed_levels column to user_progress
  try {
    const progressColumns = db.exec("PRAGMA table_info(user_progress)");
    const progressColNames = progressColumns[0]?.values?.map(col => col[1]) || [];
    if (!progressColNames.includes('claimed_levels')) {
      db.run('ALTER TABLE user_progress ADD COLUMN claimed_levels TEXT DEFAULT "[]"');
    }
  } catch (e) {}
  
  // Add profile_effect column to users
  try {
    const userColumns = db.exec("PRAGMA table_info(users)");
    const userColNames = userColumns[0]?.values?.map(col => col[1]) || [];
    if (!userColNames.includes('profile_effect')) {
      db.run('ALTER TABLE users ADD COLUMN profile_effect TEXT');
    }
  } catch (e) {}
  
  db.run(`
    CREATE TABLE IF NOT EXISTS user_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE,
      xp INTEGER DEFAULT 0,
      level INTEGER DEFAULT 1,
      completed_tasks TEXT DEFAULT '[]',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS progress_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      xp_reward INTEGER NOT NULL,
      task_type TEXT NOT NULL,
      task_data TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  // Shop/Cosmetics tables
  db.run(`
    CREATE TABLE IF NOT EXISTS shop_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('color', 'badge', 'border', 'background', 'effect')),
      value TEXT NOT NULL,
      price INTEGER NOT NULL,
      description TEXT,
      icon TEXT,
      available BOOLEAN DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS user_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      purchased_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (item_id) REFERENCES shop_items(id)
    )
  `);
  
  // Add columns to users table if they don't exist
  try {
    const userColumns = db.exec("PRAGMA table_info(users)");
    const columnNames = userColumns[0]?.values?.map(col => col[1]) || [];
    
    if (!columnNames.includes('xp')) db.run('ALTER TABLE users ADD COLUMN xp INTEGER DEFAULT 0');
    if (!columnNames.includes('level')) db.run('ALTER TABLE users ADD COLUMN level INTEGER DEFAULT 1');
    if (!columnNames.includes('profile_border')) db.run('ALTER TABLE users ADD COLUMN profile_border TEXT');
    if (!columnNames.includes('profile_background')) db.run('ALTER TABLE users ADD COLUMN profile_background TEXT');
  } catch (e) {}
  
  // Initialize progress levels (1-100) with diverse rewards
  try {
    const levelsResult = db.exec("SELECT COUNT(*) as count FROM progress_levels");
    const count = levelsResult[0]?.values?.[0]?.[0] || 0;
    if (count === 0) {
      for (let i = 1; i <= 100; i++) {
        const requiredXp = i * 100;
        let reward = null;
        let rewardType = null;
        let rewardValue = null;
        
        // Разнообразные награды
        if (i === 100) {
          reward = '🏆 Титул: Легенда Прогресса';
          rewardType = 'title';
          rewardValue = 'Легенда Прогресса';
        } else if (i === 99) {
          reward = '🎊 Конфетти эффект';
          rewardType = 'effect';
          rewardValue = 'confetti';
        } else if (i === 98) {
          reward = '❄️ Снежный эффект';
          rewardType = 'effect';
          rewardValue = 'snow';
        } else if (i === 97) {
          reward = '🔥 Огненный эффект';
          rewardType = 'effect';
          rewardValue = 'fireflies';
        } else if (i === 96) {
          reward = '💕 Сердечки эффект';
          rewardType = 'effect';
          rewardValue = 'hearts';
        } else if (i === 95) {
          reward = '🎵 Музыкальный эффект';
          rewardType = 'effect';
          rewardValue = 'music';
        } else if (i === 90) {
          reward = '👑 Королевская рамка';
          rewardType = 'border';
          rewardValue = 'royal';
        } else if (i === 85) {
          reward = '🏆 Титул: Мастер';
          rewardType = 'title';
          rewardValue = 'Мастер';
        } else if (i === 80) {
          reward = '🌌 Галактический фон';
          rewardType = 'background';
          rewardValue = 'galaxy';
        } else if (i === 75) {
          reward = '🌈 Радужная рамка';
          rewardType = 'border';
          rewardValue = 'rainbow';
        } else if (i === 70) {
          reward = '🏆 Титул: Эксперт';
          rewardType = 'title';
          rewardValue = 'Эксперт';
        } else if (i === 65) {
          reward = '💎 Осколочная рамка';
          rewardType = 'border';
          rewardValue = 'shattered';
        } else if (i === 60) {
          reward = '🌃 Ночной город фон';
          rewardType = 'background';
          rewardValue = 'nightcity';
        } else if (i === 55) {
          reward = '🏆 Титул: Ветеран';
          rewardType = 'title';
          rewardValue = 'Ветеран';
        } else if (i === 50) {
          reward = '✨ Золотая рамка';
          rewardType = 'border';
          rewardValue = 'gold';
        } else if (i === 45) {
          reward = '🌸 Сакурный фон';
          rewardType = 'background';
          rewardValue = 'sakura';
        } else if (i === 40) {
          reward = '🏆 Титул: Профи';
          rewardType = 'title';
          rewardValue = 'Профи';
        } else if (i === 35) {
          reward = '⚡ Молниевая рамка';
          rewardType = 'border';
          rewardValue = 'lightning';
        } else if (i === 30) {
          reward = '🌊 Океанский фон';
          rewardType = 'background';
          rewardValue = 'ocean';
        } else if (i === 25) {
          reward = '🏆 Титул: Опытный';
          rewardType = 'title';
          rewardValue = 'Опытный';
        } else if (i === 20) {
          reward = '🔥 Огненная рамка';
          rewardType = 'border';
          rewardValue = 'fire';
        } else if (i === 15) {
          reward = '🌅 Закатный фон';
          rewardType = 'background';
          rewardValue = 'sunset';
        } else if (i === 10) {
          reward = '🏆 Титул: Новичок';
          rewardType = 'title';
          rewardValue = 'Новичок';
        } else if (i === 5) {
          reward = '❄️ Ледяная рамка';
          rewardType = 'border';
          rewardValue = 'ice';
        } else if (i % 7 === 0) {
          // Каждые 7 уровней - титул
          const titles = ['Ученик', 'Активист', 'Отличник', 'Знаток', 'Специалист', 'Магистр', 'Грандмастер', 'Чемпион', 'Герой', 'Легенда'];
          const idx = Math.floor((i / 7)) % titles.length;
          reward = `🏆 Титул: ${titles[idx]}`;
          rewardType = 'title';
          rewardValue = titles[idx];
        } else if (i % 5 === 0) {
          // Каждые 5 уровней - рамка
          const borders = ['neon', 'stars', 'flowers', 'pixel', 'bubbles', 'ice', 'fire'];
          const borderNames = ['Неоновая', 'Звёздная', 'Цветочная', 'Пиксельная', 'Пузырьковая', 'Ледяная', 'Огненная'];
          const idx = Math.floor((i / 5)) % borders.length;
          reward = `🖼️ ${borderNames[idx]} рамка`;
          rewardType = 'border';
          rewardValue = borders[idx];
        } else if (i % 3 === 0) {
          // Каждые 3 уровня - цвет профиля
          const colors = ['#e74c3c', '#27ae60', '#f39c12', '#e91e63', '#3498db', '#9b59b6', '#1abc9c', '#f1c40f', '#95a5a6', '#2c3e50', '#ffd700'];
          const colorNames = ['Красный', 'Зелёный', 'Оранжевый', 'Розовый', 'Синий', 'Фиолетовый', 'Бирюзовый', 'Жёлтый', 'Серый', 'Чёрный', 'Золотой'];
          const idx = Math.floor((i / 3)) % colors.length;
          reward = `🎨 ${colorNames[idx]} цвет`;
          rewardType = 'color';
          rewardValue = colors[idx];
        }
        
        db.run('INSERT INTO progress_levels (level, required_xp, reward, reward_type, reward_value) VALUES (?, ?, ?, ?, ?)', 
          [i, requiredXp, reward, rewardType, rewardValue]);
      }
    }
  } catch (e) {}
  
  // Initialize default shop items
  try {
    const shopResult = db.exec("SELECT COUNT(*) as count FROM shop_items");
    const count = shopResult[0]?.values?.[0]?.[0] || 0;
    if (count === 0) {
      const defaultItems = [
        // ===== ЦВЕТА ПРОФИЛЯ =====
        ['Красный профиль', 'color', '#e74c3c', 50, 'Ярко-красный цвет профиля', '🔴'],
        ['Зеленый профиль', 'color', '#27ae60', 50, 'Изумрудный цвет профиля', '🟢'],
        ['Оранжевый профиль', 'color', '#f39c12', 50, 'Солнечный оранжевый', '🟠'],
        ['Розовый профиль', 'color', '#e91e63', 75, 'Ярко-розовый цвет', '🩷'],
        ['Синий профиль', 'color', '#3498db', 50, 'Небесно-синий цвет', '🔵'],
        ['Фиолетовый профиль', 'color', '#9b59b6', 75, 'Королевский фиолетовый', '🟣'],
        ['Бирюзовый профиль', 'color', '#1abc9c', 60, 'Морская волна', '🩵'],
        ['Желтый профиль', 'color', '#f1c40f', 50, 'Солнечный желтый', '🟡'],
        ['Серый профиль', 'color', '#95a5a6', 40, 'Сдержанный серый', '⚪'],
        ['Черный профиль', 'color', '#2c3e50', 100, 'Элегантный черный', '🖤'],
        ['Золотой профиль', 'color', '#ffd700', 150, 'Золотой цвет для избранных', '⭐'],
        ['Радужный профиль', 'color', 'rainbow', 300, 'Переливающийся радужный цвет', '🌈'],
        
        // ===== РАМКИ ПРОФИЛЯ =====
        ['Огненная рамка', 'border', 'fire', 100, 'Анимированная огненная рамка', '🔥'],
        ['Ледяная рамка', 'border', 'ice', 100, 'Холодная ледяная рамка', '❄️'],
        ['Золотая рамка', 'border', 'gold', 200, 'Роскошная золотая рамка', '✨'],
        ['Неоновая рамка', 'border', 'neon', 150, 'Яркая неоновая рамка', '💫'],
        ['Радужная рамка', 'border', 'rainbow', 250, 'Переливающаяся рамка', '🌈'],
        ['Осколочная рамка', 'border', 'shattered', 120, 'Рамка из осколков', '💎'],
        ['Пузырьковая рамка', 'border', 'bubbles', 100, 'Игривая рамка с пузырьками', '🫧'],
        ['Молниевая рамка', 'border', 'lightning', 130, 'Электрическая рамка', '⚡'],
        ['Цветочная рамка', 'border', 'flowers', 110, 'Романтичная цветочная рамка', '🌸'],
        ['Звездная рамка', 'border', 'stars', 140, 'Рамка со звездами', '⭐'],
        ['Пиксельная рамка', 'border', 'pixel', 90, 'Ретро пиксельная рамка', '🎮'],
        ['Королевская рамка', 'border', 'royal', 300, 'Роскошная королевская рамка', '👑'],
        
        // ===== ФОНЫ ПРОФИЛЯ =====
        ['Галактический фон', 'background', 'galaxy', 300, 'Космический фон профиля', '🌌'],
        ['Неоновый фон', 'background', 'neon', 250, 'Яркий неоновый фон', '🌈'],
        ['Лесной фон', 'background', 'forest', 200, 'Спокойный лесной фон', '🌲'],
        ['Океанский фон', 'background', 'ocean', 200, 'Морской фон с волнами', '🌊'],
        ['Закатный фон', 'background', 'sunset', 180, 'Теплый закатный фон', '🌅'],
        ['Ночной город', 'background', 'nightcity', 250, 'Ночной мегаполис', '🏙️'],
        ['Горный фон', 'background', 'mountains', 180, 'Величественные горы', '⛰️'],
        ['Сакурный фон', 'background', 'sakura', 220, 'Цветущая сакура', '🌸'],
        ['Абстрактный фон', 'background', 'abstract', 150, 'Абстрактные фигуры', '🎨'],
        ['Матричный фон', 'background', 'matrix', 200, 'Цифровой дождь', '💻'],
        
        // ===== ЭФФЕКТЫ ПЕРЕМЕЩЕНЫ В ПРОГРЕСС ПАСС =====
      ];
      defaultItems.forEach(item => {
        db.run('INSERT INTO shop_items (name, type, value, price, description, icon) VALUES (?, ?, ?, ?, ?, ?)', item);
      });
    }
  } catch (e) {}
  
  // Initialize default progress tasks with more XP and variety
  try {
    const tasksResult = db.exec("SELECT COUNT(*) as count FROM progress_tasks");
    const count = tasksResult[0]?.values?.[0]?.[0] || 0;
    if (count === 0) {
      const defaultTasks = [
        // ===== ЕЖЕДНЕВНЫЕ ЗАДАНИЯ =====
        ['Ежедневный вход', 'Войдите в систему сегодня', 50, 'daily_login', '{}'],
        ['Первый урок', 'Получите первую оценку за день', 75, 'daily_grade', '{}'],
        ['Активный ученик', 'Заработайте 10 баллов за день', 100, 'daily_points', '{"amount": 10}'],
        
        // ===== ЗАДАНИЯ НА БАЛЛЫ =====
        ['Начинающий', 'Накопите 50 баллов на счету', 100, 'balance_reach', '{"amount": 50}'],
        ['Богач', 'Накопите 100 баллов на счету', 200, 'balance_reach', '{"amount": 100}'],
        ['Миллионер', 'Накопите 500 баллов на счету', 500, 'balance_reach', '{"amount": 500}'],
        ['Олигарх', 'Накопите 1000 баллов на счету', 1000, 'balance_reach', '{"amount": 1000}'],
        
        // ===== ЗАДАНИЯ НА ОЦЕНКИ =====
        ['Отличник', 'Получите 5 оценок "5"', 300, 'grades_count', '{"grade": 5, "count": 5}'],
        ['Хорошист', 'Получите 10 оценок "4" или "5"', 250, 'good_grades', '{"count": 10}'],
        ['Звезда урока', 'Получите 5 баллов за один раз', 150, 'earn_points', '{"amount": 5}'],
        ['Любимый ученик', 'Получите 10 баллов за один раз', 250, 'earn_points', '{"amount": 10}'],
        
        // ===== ЗАДАНИЯ НА УРОВНИ =====
        ['Новичок', 'Достигните 5 уровня', 200, 'level_reach', '{"level": 5}'],
        ['Ученик', 'Достигните 10 уровня', 400, 'level_reach', '{"level": 10}'],
        ['Продвинутый', 'Достигните 25 уровня', 800, 'level_reach', '{"level": 25}'],
        ['Эксперт', 'Достигните 50 уровня', 1500, 'level_reach', '{"level": 50}'],
        ['Мастер', 'Достигните 75 уровня', 2500, 'level_reach', '{"level": 75}'],
        ['Легенда', 'Достигните 100 уровня', 5000, 'level_reach', '{"level": 100}'],
        
        // ===== ЗАДАНИЯ НА ПОКУПКИ =====
        ['Покупатель', 'Купите 1 предмет в магазине', 100, 'shop_purchase', '{}'],
        ['Коллекционер', 'Купите 5 предметов в магазине', 400, 'shop_purchases', '{"count": 5}'],
        ['Шопоголик', 'Купите 10 предметов в магазине', 800, 'shop_purchases', '{"count": 10}'],
        ['Модник', 'Купите 3 цвета профиля', 300, 'buy_type', '{"type": "color", "count": 3}'],
        ['Рамочный мастер', 'Купите 3 рамки', 400, 'buy_type', '{"type": "border", "count": 3}'],
        
        // ===== СПЕЦИАЛЬНЫЕ ЗАДАНИЯ =====
        ['Переписыватель', 'Используйте 3 раза переписывание работы', 500, 'immunity_count', '{"count": 3}'],
        ['Диджей', 'Закажите 3 песни на перемене', 400, 'bell_count', '{"count": 3}'],
        ['Топ ученик', 'Попадите в топ-10 лидеров', 600, 'leaderboard_top', '{"position": 10}'],
        ['Лучший из лучших', 'Станьте лидером месяца', 1000, 'monthly_leader', '{}'],
        
        // ===== ИВЕНТОВЫЕ ЗАДАНИЯ =====
        ['🏆 Чемпион', 'Получите титул', 500, 'earn_title', '{}'],
        ['🎯 Снайпер', 'Получите 5 пятерок подряд', 600, 'streak_grades', '{"grade": 5, "count": 5}'],
        ['💫 Счастливчик', 'Накопите 777 баллов', 777, 'balance_reach', '{"amount": 777}']
      ];
      defaultTasks.forEach(task => {
        db.run('INSERT INTO progress_tasks (name, description, xp_reward, task_type, task_data) VALUES (?, ?, ?, ?, ?)', task);
      });
    }
  } catch (e) {}
  
  db.run(`
    CREATE TABLE IF NOT EXISTS leader_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      month TEXT NOT NULL,
      year INTEGER NOT NULL,
      balance INTEGER NOT NULL,
      title_awarded TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (student_id) REFERENCES users(id)
    )
  `);
  
  saveDatabase();
  
  // Initialize admin account
  initAdmin();
}

function saveDatabase() {
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(DB_PATH, buffer);
}

function initAdmin() {
  const result = db.exec("SELECT id FROM users WHERE username = 'Ванчело'");
  if (result.length === 0 || result[0].values.length === 0) {
    const hashedPassword = bcrypt.hashSync('Ivan2404!', 10);
    db.run('INSERT INTO users (username, password, role, balance, class, subject) VALUES (?, ?, ?, ?, ?, ?)',
      ['Ванчело', hashedPassword, 'owner', 1000000, 'Админ', null]
    );
    saveDatabase();
    console.log('Admin account created: Ванчело');
  }
}

// Helper functions for database
function dbGet(query, params = []) {
  const stmt = db.prepare(query);
  stmt.bind(params);
  if (stmt.step()) {
    const row = stmt.getAsObject();
    stmt.free();
    return row;
  }
  stmt.free();
  return null;
}

function dbAll(query, params = []) {
  const stmt = db.prepare(query);
  stmt.bind(params);
  const results = [];
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

function dbRun(query, params = []) {
  db.run(query, params);
  saveDatabase();
  const result = db.exec('SELECT last_insert_rowid() as id');
  return { lastInsertRowid: result[0]?.values[0]?.[0] || 0 };
}

// Auth middleware
const auth = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Токен не предоставлен' });
  
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = dbGet('SELECT * FROM users WHERE id = ?', [decoded.id]);
    if (!req.user) return res.status(401).json({ error: 'Пользователь не найден' });
    next();
  } catch (err) {
    res.status(401).json({ error: 'Недействительный токен' });
  }
};

// Role check middleware
const checkRole = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Недостаточно прав' });
    }
    next();
  };
};

// ============ AUTH ROUTES ============

// Login
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  
  const user = dbGet('SELECT * FROM users WHERE username = ?', [username]);
  if (!user) {
    return res.status(401).json({ error: 'Неверное имя пользователя или пароль' });
  }
  
  const validPassword = bcrypt.compareSync(password, user.password);
  if (!validPassword) {
    return res.status(401).json({ error: 'Неверное имя пользователя или пароль' });
  }
  
  const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '24h' });
  
  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      balance: user.balance,
      subject: user.subject,
      teacher_classes: user.teacher_classes
    }
  });
});

// Register (только для учителей и модераторов через owner/moderator)
app.post('/api/register', auth, checkRole('owner', 'moderator'), (req, res) => {
  const { username, password, role, class: userClass, subject, teacherClass } = req.body;
  
  if (!['student', 'teacher', 'moderator'].includes(role)) {
    return res.status(400).json({ error: 'Недопустимая роль' });
  }
  
  // Модераторы могут создавать только учеников и учителей
  if (req.user.role === 'moderator' && role === 'moderator') {
    return res.status(403).json({ error: 'Модераторы не могут создавать других модераторов' });
  }
  
  const hashedPassword = bcrypt.hashSync(password, 10);
  
  try {
    const result = dbRun('INSERT INTO users (username, password, role, balance, class, subject, teacher_classes) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [username, hashedPassword, role, 0, userClass || null, subject || null, teacherClass || null]
    );
    res.json({ id: result.lastInsertRowid, username, role, balance: 0, class: userClass || null, subject: subject || null, teacher_classes: teacherClass || null });
  } catch (err) {
    res.status(400).json({ error: 'Пользователь уже существует' });
  }
});

// Get current user
app.get('/api/me', auth, (req, res) => {
  res.json({
    id: req.user.id,
    username: req.user.username,
    role: req.user.role,
    balance: req.user.balance,
    class: req.user.class,
    subject: req.user.subject,
    teacher_classes: req.user.teacher_classes,
    profile_color: req.user.profile_color || '#667eea',
    title: req.user.title,
    xp: req.user.xp || 0,
    level: req.user.level || 1,
    profile_border: req.user.profile_border,
    profile_background: req.user.profile_background
  });
});

// ============ TEACHER ROUTES ============

// Award points to student
app.post('/api/teacher/award', auth, checkRole('teacher', 'moderator', 'owner'), (req, res) => {
  const { studentId, grade, reason } = req.body;
  
  const student = dbGet('SELECT * FROM users WHERE id = ? AND role = ?', [studentId, 'student']);
  if (!student) {
    return res.status(404).json({ error: 'Ученик не найден' });
  }
  
  // Check if teacher can award points to this student (must be their class)
  if (req.user.role === 'teacher' && req.user.teacher_classes) {
    const teacherClasses = req.user.teacher_classes.split(',').map(c => c.trim());
    if (!teacherClasses.includes(student.class)) {
      return res.status(403).json({ error: 'Вы можете начислять баллы только ученикам своих классов' });
    }
  }
  
  // Calculate points based on grade
  let points = 0;
  if (grade === 4) points = 5;
  else if (grade === 5) points = 10;
  else if (grade === 2 || grade === 3) points = 0;
  else {
    return res.status(400).json({ error: 'Оценка должна быть от 2 до 5' });
  }
  
  // Check daily limit (20 points per day)
  const today = new Date().toISOString().split('T')[0];
  const todayPoints = dbGet(`
    SELECT COALESCE(SUM(t.amount), 0) as total 
    FROM transactions t 
    WHERE t.to_user_id = ? AND date(t.created_at) = date(?)
  `, [studentId, today]);
  
  const currentDailyTotal = todayPoints?.total || 0;
  const DAILY_LIMIT = 20;
  
  if (currentDailyTotal + points > DAILY_LIMIT) {
    const remaining = Math.max(0, DAILY_LIMIT - currentDailyTotal);
    return res.status(400).json({ 
      error: `Дневной лимит exceeded. Ученик может получить ещё максимум ${remaining} баллов сегодня. (Лимит: ${DAILY_LIMIT} баллов/день)` 
    });
  }
  
  // Bot check - simple anti-cheat
  const recentAwards = dbAll(`
    SELECT COUNT(*) as count FROM grade_awards 
    WHERE teacher_id = ? AND student_id = ? AND datetime(created_at) > datetime('now', '-1 hour')
  `, [req.user.id, studentId]);
  
  const botApproved = (recentAwards[0]?.count || 0) < 5;
  
  if (!botApproved) {
    return res.status(400).json({ error: 'Подозрительная активность. Обратитесь к модератору.' });
  }
  
  // Record the award
  dbRun('INSERT INTO grade_awards (teacher_id, student_id, grade, points, approved_by_bot) VALUES (?, ?, ?, ?, ?)',
    [req.user.id, studentId, grade, points, botApproved ? 1 : 0]
  );
  
  if (points > 0) {
    // Add points to student
    dbRun('UPDATE users SET balance = balance + ? WHERE id = ?', [points, studentId]);
    
    // Record transaction
    dbRun('INSERT INTO transactions (from_user_id, to_user_id, amount, reason, grade) VALUES (?, ?, ?, ?, ?)',
      [req.user.id, studentId, points, reason || `Оценка ${grade}`, grade]
    );
  }
  
  const newDailyTotal = currentDailyTotal + points;
  const remainingToday = DAILY_LIMIT - newDailyTotal;
  
  res.json({ 
    success: true, 
    points, 
    message: `Ученику ${student.username} начислено ${points} баллов за оценку ${grade}. Осталось на сегодня: ${remainingToday} баллов`,
    dailyTotal: newDailyTotal,
    remainingToday: remainingToday
  });
});

// Get all students (for teachers) with pagination
app.get('/api/students', auth, checkRole('teacher', 'moderator', 'owner'), (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 50;
  const offset = (page - 1) * limit;
  
  // Get total count
  const countResult = dbGet("SELECT COUNT(*) as count FROM users WHERE role = 'student'");
  const total = countResult?.count || 0;
  
  // Get paginated students
  const students = dbAll('SELECT id, username, balance, class FROM users WHERE role = ? ORDER BY id LIMIT ? OFFSET ?', ['student', limit, offset]);
  
  res.json({
    students,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  });
});

// Search students by name or ID
app.get('/api/students/search', auth, (req, res) => {
  const query = req.query.q || '';
  
  if (query.length < 2) {
    return res.json([]);
  }
  
  const students = dbAll(`
    SELECT id, username, balance, class, title, profile_color
    FROM users 
    WHERE role = 'student' AND (username LIKE ? OR id = ?)
    ORDER BY balance DESC
    LIMIT 20
  `, [`%${query}%`, parseInt(query) || 0]);
  
  res.json(students);
});

// Search all users (students, teachers, moderators)
app.get('/api/users/search', auth, (req, res) => {
  const query = req.query.q || '';
  
  if (query.length < 2) {
    return res.json([]);
  }
  
  const users = dbAll(`
    SELECT id, username, role, balance, class, title, profile_color, subject, teacher_classes
    FROM users 
    WHERE (username LIKE ? OR id = ?)
    ORDER BY 
      CASE 
        WHEN role = 'student' THEN 1
        WHEN role = 'teacher' THEN 2
        WHEN role = 'moderator' THEN 3
        ELSE 4
      END,
      balance DESC
    LIMIT 20
  `, [`%${query}%`, parseInt(query) || 0]);
  
  res.json(users);
});

// Get teacher's subject requests


// ============ STUDENT ROUTES ============

// Request immunity from grade 2
app.post('/api/student/immunity', auth, checkRole('student'), (req, res) => {
  const { subject } = req.body;
  const cost = 50;
  
  if (!subject) {
    return res.status(400).json({ error: 'Выберите предмет' });
  }
  
  // Check if user has class and it's 5 or higher
  if (!req.user.class) {
    return res.status(403).json({ error: 'У вас не указан класс. Обратитесь к модератору.' });
  }
  
  const classNumber = parseInt(req.user.class);
  if (isNaN(classNumber) || classNumber < 5) {
    return res.status(403).json({ error: 'Доступно только для учеников с 5 класса' });
  }
  
  // Check if already used today
  const today = new Date().toISOString().split('T')[0];
  const existingRequest = dbGet(`
    SELECT id FROM requests 
    WHERE student_id = ? AND type = 'immunity' 
    AND date(created_at) = date(?)
  `, [req.user.id, today]);
  
  if (existingRequest) {
    return res.status(400).json({ error: 'Вы уже использовали переписывание работы сегодня. Попробуйте завтра.' });
  }
  
  if (req.user.balance < cost) {
    return res.status(400).json({ error: `Недостаточно баллов. Нужно: ${cost}, у вас: ${req.user.balance}` });
  }
  
  // Deduct points
  dbRun('UPDATE users SET balance = balance - ? WHERE id = ?', [cost, req.user.id]);
  
  // Find teacher with this subject
  const teacher = dbGet('SELECT id FROM users WHERE role = ? AND subject = ?', ['teacher', subject]);
  
  // Create request - if teacher exists with this subject, assign to them, otherwise to moderators
  const result = dbRun('INSERT INTO requests (student_id, type, cost, subject, teacher_id) VALUES (?, ?, ?, ?, ?)',
    [req.user.id, 'immunity', cost, subject, teacher ? teacher.id : null]
  );
  
  const recipient = teacher ? 'учителю' : 'модераторам';
  res.json({ 
    success: true, 
    message: `Запрос на переписывание работы по предмету "${subject}" отправлен ${recipient}`,
    requestId: result.lastInsertRowid
  });
});

// Request custom bell
app.post('/api/student/bell', auth, checkRole('student'), (req, res) => {
  const { mediaUrl, songName } = req.body;
  const cost = 40;
  
  // Either mediaUrl or songName must be provided
  if (!mediaUrl && !songName) {
    return res.status(400).json({ error: 'Укажите ссылку или название песни' });
  }
  
  // Check if user has class and it's 5 or higher
  if (!req.user.class) {
    return res.status(403).json({ error: 'У вас не указан класс. Обратитесь к модератору.' });
  }
  
  const classNumber = parseInt(req.user.class);
  if (isNaN(classNumber) || classNumber < 5) {
    return res.status(403).json({ error: 'Доступно только для учеников с 5 класса' });
  }
  
  // Check if already used today
  const today = new Date().toISOString().split('T')[0];
  const existingRequest = dbGet(`
    SELECT id FROM requests 
    WHERE student_id = ? AND type = 'bell' 
    AND date(created_at) = date(?)
  `, [req.user.id, today]);
  
  if (existingRequest) {
    return res.status(400).json({ error: 'Вы уже заказывали песню сегодня. Попробуйте завтра.' });
  }
  
  if (req.user.balance < cost) {
    return res.status(400).json({ error: `Недостаточно баллов. Нужно: ${cost}, у вас: ${req.user.balance}` });
  }
  
  // Deduct points
  dbRun('UPDATE users SET balance = balance - ? WHERE id = ?', [cost, req.user.id]);
  
  // Create request for moderators (subject stores song name)
  const result = dbRun('INSERT INTO requests (student_id, type, cost, media_url, song_name, subject) VALUES (?, ?, ?, ?, ?, ?)',
    [req.user.id, 'bell', cost, mediaUrl || '', songName || '', songName || 'Песня']
  );
  
  res.json({ 
    success: true, 
    message: 'Запрос на песню на перемене отправлен модераторам',
    requestId: result.lastInsertRowid
  });
});

// Get student's balance and history
app.get('/api/student/balance', auth, checkRole('student'), (req, res) => {
  const transactions = dbAll(`
    SELECT t.id, t.from_user_id, t.to_user_id, t.amount, t.reason, t.grade, t.created_at, u.username as from_username 
    FROM transactions t 
    LEFT JOIN users u ON t.from_user_id = u.id 
    WHERE t.to_user_id = ?
    ORDER BY t.created_at DESC
  `, [req.user.id]);
  
  const requests = dbAll(`
    SELECT r.id, r.student_id, r.type, r.status, r.cost, r.subject, r.media_url, r.song_name, r.media_type, r.processed_by, r.created_at, r.processed_at, u.username as processed_by_name 
    FROM requests r 
    LEFT JOIN users u ON r.processed_by = u.id
    WHERE r.student_id = ?
    ORDER BY r.created_at DESC
  `, [req.user.id]);
  
  res.json({
    balance: req.user.balance,
    class: req.user.class,
    transactions,
    requests
  });
});

// Get teacher's pending requests (requests for their subject)
app.get('/api/teacher/my-requests', auth, checkRole('teacher'), (req, res) => {
  if (!req.user.subject || !req.user.teacher_classes) {
    return res.json([]);
  }
  
  // Get teacher's classes
  const teacherClasses = req.user.teacher_classes.split(',').map(c => c.trim());
  
  // Get requests for teacher's subject AND teacher's classes
  const requests = dbAll(`
    SELECT r.id, r.student_id, r.type, r.status, r.cost, r.subject, r.media_url, r.song_name, r.media_type, r.created_at, 
           u.username as student_name, u.class as student_class
    FROM requests r 
    JOIN users u ON r.student_id = u.id
    WHERE r.status = 'pending' AND r.subject = ? AND r.type = 'immunity'
    ORDER BY r.created_at DESC
  `, [req.user.subject]);
  
  // Filter by teacher's classes
  const filteredRequests = requests.filter(r => teacherClasses.includes(r.student_class));
  
  res.json(filteredRequests);
});

// ============ MODERATOR ROUTES ============

// Get all pending requests (moderators see requests without assigned teacher OR all if owner)
app.get('/api/moderator/requests', auth, checkRole('moderator', 'owner'), (req, res) => {
  let query = `
    SELECT r.id, r.student_id, r.type, r.status, r.cost, r.subject, r.media_url, r.song_name, r.media_type, r.teacher_id, r.processed_by, r.created_at, r.processed_at, u.username as student_name, u.class as student_class
    FROM requests r 
    JOIN users u ON r.student_id = u.id
    WHERE r.status = 'pending'
  `;
  
  // Moderators only see requests without a teacher assigned (or bell requests)
  if (req.user.role === 'moderator') {
    query += ` AND (r.teacher_id IS NULL OR r.type = 'bell')`;
  }
  
  query += ` ORDER BY r.created_at DESC`;
  
  const requests = dbAll(query);
  res.json(requests);
});

// Get all requests (including processed)
app.get('/api/moderator/requests/all', auth, checkRole('moderator', 'owner'), (req, res) => {
  const requests = dbAll(`
    SELECT r.id, r.student_id, r.type, r.status, r.cost, r.subject, r.media_url, r.media_type, r.processed_by, r.created_at, r.processed_at, u.username as student_name, u.class as student_class, u2.username as processed_by_name
    FROM requests r 
    JOIN users u ON r.student_id = u.id
    LEFT JOIN users u2 ON r.processed_by = u2.id
    ORDER BY r.created_at DESC
  `);
  
  res.json(requests);
});

// Approve/reject request
app.post('/api/moderator/requests/:id', auth, checkRole('moderator', 'owner'), (req, res) => {
  const { status } = req.body;
  const requestId = req.params.id;
  
  const request = dbGet('SELECT * FROM requests WHERE id = ?', [requestId]);
  if (!request) {
    return res.status(404).json({ error: 'Запрос не найден' });
  }
  
  if (request.status !== 'pending') {
    return res.status(400).json({ error: 'Запрос уже обработан' });
  }
  
  // Update request
  dbRun(`
    UPDATE requests 
    SET status = ?, processed_by = ?, processed_at = datetime('now')
    WHERE id = ?
  `, [status, req.user.id, requestId]);
  
  // If rejected, return points to student
  if (status === 'rejected') {
    dbRun('UPDATE users SET balance = balance + ? WHERE id = ?', [request.cost, request.student_id]);
  }
  
  res.json({ 
    success: true, 
    message: `Запрос ${status === 'approved' ? 'одобрен' : 'отклонён'}` 
  });
});

// Teacher process request (only for their classes)
app.post('/api/teacher/requests/:id', auth, checkRole('teacher'), (req, res) => {
  const { status } = req.body;
  const requestId = req.params.id;
  
  const request = dbGet(`
    SELECT r.*, u.class as student_class
    FROM requests r
    JOIN users u ON r.student_id = u.id
    WHERE r.id = ?
  `, [requestId]);
  
  if (!request) {
    return res.status(404).json({ error: 'Запрос не найден' });
  }
  
  if (request.status !== 'pending') {
    return res.status(400).json({ error: 'Запрос уже обработан' });
  }
  
  // Check if teacher has this class
  if (!req.user.teacher_classes) {
    return res.status(403).json({ error: 'У вас не указаны классы' });
  }
  
  const teacherClasses = req.user.teacher_classes.split(',').map(c => c.trim());
  if (!teacherClasses.includes(request.student_class)) {
    return res.status(403).json({ error: 'Вы можете обрабатывать запросы только от своих классов' });
  }
  
  // Check if request subject matches teacher's subject
  if (request.subject !== req.user.subject) {
    return res.status(403).json({ error: 'Этот запрос не по вашему предмету' });
  }
  
  // Update request
  dbRun(`
    UPDATE requests 
    SET status = ?, processed_by = ?, processed_at = datetime('now')
    WHERE id = ?
  `, [status, req.user.id, requestId]);
  
  // If rejected, return points to student
  if (status === 'rejected') {
    dbRun('UPDATE users SET balance = balance + ? WHERE id = ?', [request.cost, request.student_id]);
  }
  
  res.json({ 
    success: true, 
    message: `Запрос ${status === 'approved' ? 'одобрен' : 'отклонён'}` 
  });
});

// Get all users with pagination
app.get('/api/moderator/users', auth, checkRole('moderator', 'owner'), (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 100;
  const offset = (page - 1) * limit;
  const roleFilter = req.query.role;
  
  // Build query based on filters
  let countQuery = "SELECT COUNT(*) as count FROM users WHERE 1=1";
  let dataQuery = "SELECT id, username, role, balance, class, subject, title, created_at FROM users WHERE 1=1";
  let params = [];
  
  if (roleFilter && ['student', 'teacher', 'moderator'].includes(roleFilter)) {
    countQuery += " AND role = ?";
    dataQuery += " AND role = ?";
    params.push(roleFilter);
  }
  
  // Get total count
  const countResult = dbGet(countQuery, params);
  const total = countResult?.count || 0;
  
  // Get paginated users
  dataQuery += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
  const users = dbAll(dataQuery, [...params, limit, offset]);
  
  res.json({
    users,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  });
});

// Add points to any user (moderators have infinite points)
app.post('/api/moderator/add-points', auth, checkRole('moderator', 'owner'), (req, res) => {
  const { userId, amount, reason } = req.body;
  
  const user = dbGet('SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) {
    return res.status(404).json({ error: 'Пользователь не найден' });
  }
  
  // Add points
  dbRun('UPDATE users SET balance = balance + ? WHERE id = ?', [amount, userId]);
  
  // Record transaction
  dbRun('INSERT INTO transactions (from_user_id, to_user_id, amount, reason) VALUES (?, ?, ?, ?)',
    [req.user.id, userId, amount, reason || 'Начисление модератором']
  );
  
  res.json({ success: true, message: `Начислено ${amount} баллов пользователю ${user.username}` });
});

// Delete user
app.delete('/api/moderator/users/:id', auth, checkRole('owner'), (req, res) => {
  const userId = req.params.id;
  
  const user = dbGet('SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) {
    return res.status(404).json({ error: 'Пользователь не найден' });
  }
  
  if (user.role === 'owner') {
    return res.status(403).json({ error: 'Нельзя удалить владельца' });
  }
  
  dbRun('DELETE FROM users WHERE id = ?', [userId]);
  
  res.json({ success: true, message: `Пользователь ${user.username} удалён` });
});

// ============ PROFILE ROUTES ============

// Update profile color
app.post('/api/student/profile/color', auth, checkRole('student'), (req, res) => {
  const { color } = req.body;
  
  if (!color || !/^#[0-9A-Fa-f]{6}$/.test(color)) {
    return res.status(400).json({ error: 'Неверный формат цвета' });
  }
  
  dbRun('UPDATE users SET profile_color = ? WHERE id = ?', [color, req.user.id]);
  
  res.json({ success: true, message: 'Цвет профиля обновлен' });
});

// Update profile border
app.post('/api/student/profile/border', auth, checkRole('student'), (req, res) => {
  const { border } = req.body;
  
  dbRun('UPDATE users SET profile_border = ? WHERE id = ?', [border || null, req.user.id]);
  
  res.json({ success: true, message: 'Рамка профиля обновлена' });
});

// Update profile background
app.post('/api/student/profile/background', auth, checkRole('student'), (req, res) => {
  const { background } = req.body;
  
  dbRun('UPDATE users SET profile_background = ? WHERE id = ?', [background || null, req.user.id]);
  
  res.json({ success: true, message: 'Фон профиля обновлен' });
});

// Set user title (moderator only)
app.post('/api/moderator/set-title', auth, checkRole('moderator', 'owner'), (req, res) => {
  try {
    const { userId, title } = req.body;
    
    const user = dbGet('SELECT * FROM users WHERE id = ?', [userId]);
    if (!user) {
      return res.status(404).json({ error: 'Пользователь не найден' });
    }
    
    dbRun('UPDATE users SET title = ? WHERE id = ?', [title || null, userId]);
    
    // Also grant the title to user's available titles
    const titleRecord = dbGet('SELECT id FROM titles WHERE name = ?', [title]);
    if (titleRecord) {
      try {
        dbRun('INSERT INTO user_titles (user_id, title_id) VALUES (?, ?)', [userId, titleRecord.id]);
      } catch (e) {
        // Already has this title
      }
    }
    
    res.json({ success: true, message: `Титул "${title}" установлен для ${user.username}` });
  } catch (err) {
    console.error('Error in /api/moderator/set-title:', err);
    res.status(500).json({ error: 'Ошибка при установке титула' });
  }
});

// Get all available titles
app.get('/api/titles', auth, (req, res) => {
  const titles = dbAll('SELECT * FROM titles ORDER BY created_at DESC');
  res.json(titles);
});

// Get user's earned titles
app.get('/api/student/titles', auth, checkRole('student'), (req, res) => {
  const titles = dbAll(`
    SELECT t.*, ut.earned_at 
    FROM titles t 
    JOIN user_titles ut ON t.id = ut.title_id 
    WHERE ut.user_id = ?
    ORDER BY ut.earned_at DESC
  `, [req.user.id]);
  
  res.json(titles);
});

// Set student's active title
app.post('/api/student/title', auth, checkRole('student'), (req, res) => {
  const { titleName } = req.body;
  
  if (!titleName) {
    dbRun('UPDATE users SET title = NULL WHERE id = ?', [req.user.id]);
    return res.json({ success: true, message: 'Титул снят' });
  }
  
  // Check if user has this title
  const userTitle = dbGet(`
    SELECT t.* 
    FROM titles t 
    JOIN user_titles ut ON t.id = ut.title_id 
    WHERE ut.user_id = ? AND t.name = ?
  `, [req.user.id, titleName]);
  
  if (!userTitle) {
    return res.status(403).json({ error: 'У вас нет этого титула' });
  }
  
  dbRun('UPDATE users SET title = ? WHERE id = ?', [titleName, req.user.id]);
  
  res.json({ success: true, message: `Титул "${titleName}" установлен` });
});

// Grant title to user (moderator gives title permanently)
app.post('/api/moderator/grant-title', auth, checkRole('moderator', 'owner'), (req, res) => {
  const { userId, titleName } = req.body;
  
  try {
    // Create title if not exists
    dbRun('INSERT OR IGNORE INTO titles (name, icon) VALUES (?, ?)', [titleName, '🏆']);
    
    const titleRecord = dbGet('SELECT id FROM titles WHERE name = ?', [titleName]);
    
    if (!titleRecord) {
      return res.status(500).json({ error: 'Ошибка создания титула' });
    }
    
    // Grant title to user
    try {
      dbRun('INSERT INTO user_titles (user_id, title_id) VALUES (?, ?)', [userId, titleRecord.id]);
    } catch (e) {
      // Already has this title
    }
    
    // Set as active title
    dbRun('UPDATE users SET title = ? WHERE id = ?', [titleName, userId]);
    
    const user = dbGet('SELECT username FROM users WHERE id = ?', [userId]);
    
    res.json({ success: true, message: `Титул "${titleName}" выдан пользователю ${user?.username}` });
  } catch (err) {
    console.error('Error granting title:', err);
    res.status(500).json({ error: 'Ошибка при выдаче титула' });
  }
});

// Get all available badges
app.get('/api/badges', auth, (req, res) => {
  const badges = dbAll('SELECT * FROM badges ORDER BY created_at DESC');
  res.json(badges);
});

// Get user's earned badges
app.get('/api/student/badges', auth, checkRole('student'), (req, res) => {
  const badges = dbAll(`
    SELECT b.*, ub.earned_at 
    FROM badges b 
    JOIN user_badges ub ON b.id = ub.badge_id 
    WHERE ub.user_id = ?
    ORDER BY ub.earned_at DESC
  `, [req.user.id]);
  
  res.json(badges);
});

// Get leaderboard (top students)
app.get('/api/leaderboard', auth, (req, res) => {
  const leaderboard = dbAll(`
    SELECT id, username, balance, class, title, profile_color
    FROM users 
    WHERE role = 'student' 
    ORDER BY balance DESC 
    LIMIT 100
  `);
  
  res.json(leaderboard);
});

// Get user's rank in leaderboard
app.get('/api/student/rank', auth, checkRole('student'), (req, res) => {
  const result = dbGet(`
    SELECT COUNT(*) + 1 as rank
    FROM users
    WHERE role = 'student' AND balance > ?
  `, [req.user.balance]);
  
  res.json({ rank: result?.rank || 1, balance: req.user.balance });
});

// Get monthly leader
app.get('/api/leaderboard/monthly', auth, (req, res) => {
  try {
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    
    // Get all students with their balances
    const students = dbAll(`
      SELECT id, username, balance, class, title
      FROM users 
      WHERE role = 'student' 
      ORDER BY balance DESC 
      LIMIT 1
    `);
    
    if (students.length > 0) {
      res.json({ leader: students[0], month: currentMonth, year: currentYear });
    } else {
      res.json({ leader: null, month: currentMonth, year: currentYear });
    }
  } catch (err) {
    console.error('Error in /api/leaderboard/monthly:', err);
    res.status(500).json({ error: 'Ошибка при получении лидера месяца' });
  }
});

// Get user profile by ID
app.get('/api/user/:id', auth, (req, res) => {
  const user = dbGet(`
    SELECT id, username, role, balance, class, subject, profile_color, profile_border, profile_background, title, teacher_classes, xp, level, created_at
    FROM users 
    WHERE id = ?
  `, [req.params.id]);
  
  if (!user) {
    return res.status(404).json({ error: 'Пользователь не найден' });
  }
  
  // Get user badges
  const badges = dbAll(`
    SELECT b.*, ub.earned_at 
    FROM badges b 
    JOIN user_badges ub ON b.id = ub.badge_id 
    WHERE ub.user_id = ?
    ORDER BY ub.earned_at DESC
  `, [user.id]);
  
  // Get user titles
  const titles = dbAll(`
    SELECT t.*, ut.earned_at 
    FROM titles t 
    JOIN user_titles ut ON t.id = ut.title_id 
    WHERE ut.user_id = ?
    ORDER BY ut.earned_at DESC
  `, [user.id]);
  
  res.json({ ...user, badges, titles });
});

// ============ STATS ROUTES ============

app.get('/api/stats', auth, (req, res) => {
  const totalStudents = dbGet("SELECT COUNT(*) as count FROM users WHERE role = 'student'").count || 0;
  const totalTeachers = dbGet("SELECT COUNT(*) as count FROM users WHERE role = 'teacher'").count || 0;
  const totalModerators = dbGet("SELECT COUNT(*) as count FROM users WHERE role = 'moderator'").count || 0;
  const totalResult = dbGet("SELECT COALESCE(SUM(amount), 0) as total FROM transactions");
  const totalPointsAwarded = totalResult?.total || 0;
  const pendingResult = dbGet("SELECT COUNT(*) as count FROM requests WHERE status = 'pending'");
  const pendingRequests = pendingResult?.count || 0;
  
  const stats = {
    totalStudents,
    totalTeachers,
    totalModerators,
    totalPointsAwarded,
    pendingRequests
  };
  
  res.json(stats);
});

// ============ PROFILE ROUTES ============

// Get user profile (for any role)
app.get('/api/profile/:id?', auth, (req, res) => {
  const userId = req.params.id || req.user.id;
  const user = dbGet(`
    SELECT id, username, role, balance, class, subject, teacher_classes, 
           profile_color, title, xp, level, profile_border, profile_background, created_at
    FROM users WHERE id = ?
  `, [userId]);
  
  if (!user) {
    return res.status(404).json({ error: 'Пользователь не найден' });
  }
  
  // Get purchases
  const purchases = dbAll(`
    SELECT si.* FROM shop_items si
    JOIN user_purchases up ON si.id = up.item_id
    WHERE up.user_id = ?
  `, [userId]);
  
  res.json({ ...user, purchases });
});

// Update profile color (for all roles)
app.post('/api/profile/color', auth, (req, res) => {
  const { color } = req.body;
  
  if (!color || !/^#[0-9A-Fa-f]{6}$/.test(color)) {
    return res.status(400).json({ error: 'Неверный формат цвета' });
  }
  
  dbRun('UPDATE users SET profile_color = ? WHERE id = ?', [color, req.user.id]);
  res.json({ success: true, message: 'Цвет профиля обновлен' });
});

// Update profile border
app.post('/api/profile/border', auth, (req, res) => {
  const { border } = req.body;
  
  if (!border) {
    return res.status(400).json({ error: 'Укажите рамку' });
  }
  
  dbRun('UPDATE users SET profile_border = ? WHERE id = ?', [border, req.user.id]);
  res.json({ success: true, message: 'Рамка профиля обновлена' });
});

// Change password
app.post('/api/profile/password', auth, (req, res) => {
  const { currentPassword, newPassword } = req.body;
  
  const validPassword = bcrypt.compareSync(currentPassword, req.user.password);
  if (!validPassword) {
    return res.status(400).json({ error: 'Неверный текущий пароль' });
  }
  
  const hashedPassword = bcrypt.hashSync(newPassword, 10);
  dbRun('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, req.user.id]);
  res.json({ success: true, message: 'Пароль успешно изменен' });
});

// Set title (owner only for others, any for self from owned titles)
app.post('/api/profile/title', auth, (req, res) => {
  const { userId, title } = req.body;
  
  // Only owner can set titles for others
  if (userId && userId !== req.user.id && req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Только владелец может устанавливать титулы другим пользователям' });
  }
  
  const targetUserId = userId || req.user.id;
  
  // If setting title for someone else, check if owner
  if (targetUserId !== req.user.id) {
    dbRun('UPDATE users SET title = ? WHERE id = ?', [title, targetUserId]);
    res.json({ success: true, message: 'Титул установлен' });
  } else {
    // Setting own title - check if they have it
    dbRun('UPDATE users SET title = ? WHERE id = ?', [title, targetUserId]);
    res.json({ success: true, message: 'Титул установлен' });
  }
});

// ============ PROGRESS PASS ROUTES ============

// Get user progress
app.get('/api/progress', auth, checkRole('student'), (req, res) => {
  let progress = dbGet('SELECT * FROM user_progress WHERE user_id = ?', [req.user.id]);
  
  if (!progress) {
    dbRun('INSERT INTO user_progress (user_id) VALUES (?)', [req.user.id]);
    progress = { user_id: req.user.id, xp: 0, level: 1, completed_tasks: '[]' };
  }
  
  const tasks = dbAll('SELECT * FROM progress_tasks');
  const levels = dbAll('SELECT * FROM progress_levels ORDER BY level');
  
  res.json({ progress, tasks, levels });
});

// Complete task
app.post('/api/progress/task/:taskId', auth, checkRole('student'), (req, res) => {
  const taskId = req.params.taskId;
  const task = dbGet('SELECT * FROM progress_tasks WHERE id = ?', [taskId]);
  
  if (!task) {
    return res.status(404).json({ error: 'Задание не найдено' });
  }
  
  let progress = dbGet('SELECT * FROM user_progress WHERE user_id = ?', [req.user.id]);
  if (!progress) {
    dbRun('INSERT INTO user_progress (user_id) VALUES (?)', [req.user.id]);
    progress = { user_id: req.user.id, xp: 0, level: 1, completed_tasks: '[]' };
  }
  
  const completedTasks = JSON.parse(progress.completed_tasks || '[]');
  if (completedTasks.includes(taskId)) {
    return res.status(400).json({ error: 'Задание уже выполнено' });
  }
  
  // Add XP
  completedTasks.push(parseInt(taskId));
  const newXp = progress.xp + task.xp_reward;
  
  // Check level up
  const currentLevel = dbGet('SELECT * FROM progress_levels WHERE level = ?', [progress.level]);
  const nextLevel = dbGet('SELECT * FROM progress_levels WHERE level = ?', [progress.level + 1]);
  
  let newLevel = progress.level;
  let levelUp = false;
  
  if (nextLevel && newXp >= nextLevel.required_xp) {
    newLevel = progress.level + 1;
    levelUp = true;
    
    // Check if level 100 - grant title
    if (newLevel === 100) {
      dbRun('UPDATE users SET title = ? WHERE id = ?', ['Легенда Прогресса', req.user.id]);
    }
    
    // Check level rewards
    const levelData = dbGet('SELECT * FROM progress_levels WHERE level = ?', [newLevel]);
    if (levelData && levelData.reward && levelData.reward.includes('баллов')) {
      const points = parseInt(levelData.reward.match(/\d+/)[0]);
      dbRun('UPDATE users SET balance = balance + ? WHERE id = ?', [points, req.user.id]);
    }
  }
  
  dbRun(`
    UPDATE user_progress 
    SET xp = ?, level = ?, completed_tasks = ?, updated_at = datetime('now')
    WHERE user_id = ?
  `, [newXp, newLevel, JSON.stringify(completedTasks), req.user.id]);
  
  res.json({ 
    success: true, 
    xp: newXp, 
    level: newLevel, 
    levelUp,
    reward: levelUp ? nextLevel.reward : null
  });
});

// Claim level reward
app.post('/api/progress/claim-level/:level', auth, checkRole('student'), (req, res) => {
  const level = parseInt(req.params.level);
  
  const progress = dbGet('SELECT * FROM user_progress WHERE user_id = ?', [req.user.id]);
  if (!progress) {
    return res.status(404).json({ error: 'Прогресс не найден' });
  }
  
  // Check if user has passed this level
  if (progress.level < level) {
    return res.status(400).json({ error: 'Вы ещё не достигли этот уровень' });
  }
  
  // Check if already claimed
  const claimedLevels = JSON.parse(progress.claimed_levels || '[]');
  if (claimedLevels.includes(level)) {
    return res.status(400).json({ error: 'Награда уже получена' });
  }
  
  // Get level data
  const levelData = dbGet('SELECT * FROM progress_levels WHERE level = ?', [level]);
  if (!levelData || !levelData.reward_type) {
    return res.status(404).json({ error: 'Награда не найдена' });
  }
  
  // Grant reward
  let message = '';
  
  if (levelData.reward_type === 'points') {
    dbRun('UPDATE users SET balance = balance + ? WHERE id = ?', [levelData.reward_value, req.user.id]);
    message = `Получено ${levelData.reward_value} баллов!`;
  } else if (levelData.reward_type === 'title') {
    dbRun('UPDATE users SET title = ? WHERE id = ?', [levelData.reward_value, req.user.id]);
    message = `Получен титул: ${levelData.reward_value}!`;
  } else if (levelData.reward_type === 'border') {
    dbRun('UPDATE users SET profile_border = ? WHERE id = ?', [levelData.reward_value, req.user.id]);
    message = `Получена рамка: ${levelData.reward}!`;
  } else if (levelData.reward_type === 'background') {
    dbRun('UPDATE users SET profile_background = ? WHERE id = ?', [levelData.reward_value, req.user.id]);
    message = `Получен фон: ${levelData.reward}!`;
  } else if (levelData.reward_type === 'effect') {
    dbRun('UPDATE users SET profile_effect = ? WHERE id = ?', [levelData.reward_value, req.user.id]);
    message = `Получен эффект: ${levelData.reward}!`;
  } else if (levelData.reward_type === 'color') {
    dbRun('UPDATE users SET profile_color = ? WHERE id = ?', [levelData.reward_value, req.user.id]);
    message = `Получен цвет профиля: ${levelData.reward}!`;
  }
  
  // Mark as claimed
  claimedLevels.push(level);
  dbRun('UPDATE user_progress SET claimed_levels = ? WHERE user_id = ?', [JSON.stringify(claimedLevels), req.user.id]);
  
  res.json({ success: true, message });
});

// Try to complete a task (checks if conditions are met)
app.post('/api/progress/complete-task/:taskId', auth, checkRole('student'), (req, res) => {
  const taskId = parseInt(req.params.taskId);
  const task = dbGet('SELECT * FROM progress_tasks WHERE id = ?', [taskId]);
  
  if (!task) {
    return res.status(404).json({ error: 'Задание не найдено' });
  }
  
  let progress = dbGet('SELECT * FROM user_progress WHERE user_id = ?', [req.user.id]);
  if (!progress) {
    dbRun('INSERT INTO user_progress (user_id) VALUES (?)', [req.user.id]);
    progress = { user_id: req.user.id, xp: 0, level: 1, completed_tasks: '[]' };
  }
  
  const completedTasks = JSON.parse(progress.completed_tasks || '[]');
  if (completedTasks.includes(taskId)) {
    return res.status(400).json({ error: 'Задание уже выполнено', message: 'Задание уже выполнено!' });
  }
  
  const taskData = JSON.parse(task.task_data || '{}');
  let canComplete = false;
  
  // Check task conditions
  switch (task.task_type) {
    case 'daily_login':
      canComplete = true; // Уже залогинился
      break;
    case 'balance_reach':
      canComplete = req.user.balance >= (taskData.amount || 0);
      break;
    case 'level_reach':
      canComplete = progress.level >= (taskData.level || 1);
      break;
    case 'shop_purchase':
    case 'shop_purchases':
      const purchases = dbAll('SELECT COUNT(*) as count FROM user_purchases WHERE user_id = ?', [req.user.id]);
      canComplete = (purchases[0]?.count || 0) >= (taskData.count || 1);
      break;
    default:
      canComplete = false;
  }
  
  if (!canComplete) {
    return res.json({ success: false, message: `Сначала выполни условие: ${task.description}` });
  }
  
  // Complete the task
  completedTasks.push(taskId);
  const newXp = progress.xp + task.xp_reward;
  
  // Check level up
  let newLevel = progress.level;
  let levelUp = false;
  const nextLevel = dbGet('SELECT * FROM progress_levels WHERE level = ?', [progress.level + 1]);
  
  if (nextLevel && newXp >= nextLevel.required_xp) {
    newLevel = progress.level + 1;
    levelUp = true;
  }
  
  dbRun(`
    UPDATE user_progress 
    SET xp = ?, level = ?, completed_tasks = ?, updated_at = datetime('now')
    WHERE user_id = ?
  `, [newXp, newLevel, JSON.stringify(completedTasks), req.user.id]);
  
  res.json({ 
    success: true, 
    xp: newXp, 
    level: newLevel, 
    levelUp,
    message: `+${task.xp_reward} XP!`
  });
});

// ============ SHOP ROUTES ============

// Get shop items
app.get('/api/shop', auth, (req, res) => {
  const items = dbAll('SELECT * FROM shop_items WHERE available = 1');
  const purchases = dbAll(`
    SELECT item_id FROM user_purchases WHERE user_id = ?
  `, [req.user.id]);
  
  const purchasedIds = purchases.map(p => p.item_id);
  const itemsWithStatus = items.map(item => ({
    ...item,
    purchased: purchasedIds.includes(item.id)
  }));
  
  res.json(itemsWithStatus);
});

// Purchase item
app.post('/api/shop/buy/:itemId', auth, (req, res) => {
  const itemId = req.params.itemId;
  const item = dbGet('SELECT * FROM shop_items WHERE id = ? AND available = 1', [itemId]);
  
  if (!item) {
    return res.status(404).json({ error: 'Предмет не найден' });
  }
  
  // Check if already purchased
  const existing = dbGet(
    'SELECT * FROM user_purchases WHERE user_id = ? AND item_id = ?',
    [req.user.id, itemId]
  );
  
  if (existing) {
    return res.status(400).json({ error: 'Вы уже купили этот предмет' });
  }
  
  // Owner gets everything for free
  const isOwner = req.user.role === 'owner';
  
  // Check balance (skip for owner)
  if (!isOwner && req.user.balance < item.price) {
    return res.status(400).json({ error: 'Недостаточно баллов' });
  }
  
  // Purchase (deduct points only if not owner)
  if (!isOwner) {
    dbRun('UPDATE users SET balance = balance - ? WHERE id = ?', [item.price, req.user.id]);
  }
  dbRun('INSERT INTO user_purchases (user_id, item_id) VALUES (?, ?)', [req.user.id, itemId]);
  
  // Apply item
  if (item.type === 'color') {
    dbRun('UPDATE users SET profile_color = ? WHERE id = ?', [item.value, req.user.id]);
  } else if (item.type === 'border') {
    dbRun('UPDATE users SET profile_border = ? WHERE id = ?', [item.value, req.user.id]);
  } else if (item.type === 'background') {
    dbRun('UPDATE users SET profile_background = ? WHERE id = ?', [item.value, req.user.id]);
  }
  
  // Progress task completion (for students only)
  if (req.user.role === 'student') {
    const purchases = dbAll('SELECT COUNT(*) as count FROM user_purchases WHERE user_id = ?', [req.user.id]);
    if (purchases[0].count === 1) {
      // First purchase - complete task
      const task = dbGet('SELECT * FROM progress_tasks WHERE task_type = ?', ['shop_purchase']);
      if (task) {
        let progress = dbGet('SELECT * FROM user_progress WHERE user_id = ?', [req.user.id]);
        if (progress) {
          const completedTasks = JSON.parse(progress.completed_tasks || '[]');
          if (!completedTasks.includes(task.id)) {
            completedTasks.push(task.id);
            dbRun('UPDATE user_progress SET xp = xp + ?, completed_tasks = ? WHERE user_id = ?',
              [task.xp_reward, JSON.stringify(completedTasks), req.user.id]);
          }
        }
      }
    }
  }
  
  res.json({ 
    success: true, 
    message: isOwner ? `${item.name} получен бесплатно!` : `${item.name} куплен!`, 
    newBalance: isOwner ? req.user.balance : req.user.balance - item.price 
  });
});

// Initialize database and start server
initDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`🚀 Сервер запущен на http://localhost:${PORT}`);
    console.log(`📚 Школьная система баллов готова к работе!`);
  });
}).catch(err => {
  console.error('Ошибка инициализации базы данных:', err);
  process.exit(1);
});


// ============ OWNER ROUTES ============

// Delete all accounts except owner
app.post('/api/owner/clear-accounts', auth, checkRole('owner'), (req, res) => {
  try {
    // Delete all users except owner
    dbRun('DELETE FROM users WHERE role != ?', ['owner']);
    dbRun('DELETE FROM transactions');
    dbRun('DELETE FROM requests');
    dbRun('DELETE FROM grade_awards');
    dbRun('DELETE FROM user_progress');
    dbRun('DELETE FROM user_purchases');
    
    res.json({ success: true, message: 'Все аккаунты удалены (кроме владельца)' });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка при удалении аккаунтов' });
  }
});

// Reset all balances (keep cosmetics)
app.post('/api/owner/reset-balances', auth, checkRole('owner'), (req, res) => {
  try {
    dbRun('UPDATE users SET balance = 0 WHERE role != ?', ['owner']);
    dbRun('DELETE FROM transactions');
    dbRun('DELETE FROM requests');
    
    res.json({ success: true, message: 'Балансы всех пользователей сброшены' });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка при сбросе балансов' });
  }
});

// Get all users with temporary passwords (owner only)
app.get('/api/owner/users-with-passwords', auth, checkRole('owner'), (req, res) => {
  const users = dbAll(`
    SELECT id, username, role, class, subject, teacher_classes, balance
    FROM users 
    WHERE role != 'owner'
    ORDER BY 
      CASE 
        WHEN role = 'student' THEN 1
        WHEN role = 'teacher' THEN 2
        WHEN role = 'moderator' THEN 3
        ELSE 4
      END,
      id
  `);
  
  // Generate temporary passwords for each user
  const usersWithTempPasswords = users.map(u => {
    const tempPassword = Math.random().toString(36).substring(2, 10);
    const hashedPassword = bcrypt.hashSync(tempPassword, 10);
    dbRun('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, u.id]);
    return { ...u, tempPassword };
  });
  
  res.json(usersWithTempPasswords);
});

// Export all users with passwords for distribution
app.get('/api/owner/export-users', auth, checkRole('owner'), (req, res) => {
  const users = dbAll(`
    SELECT id, username, role, class, subject, teacher_classes
    FROM users 
    WHERE role != 'owner'
    ORDER BY 
      CASE 
        WHEN role = 'student' THEN 1
        WHEN role = 'teacher' THEN 2
        WHEN role = 'moderator' THEN 3
        ELSE 4
      END,
      id
  `);
  
  // Generate new random passwords for export
  const usersWithPasswords = users.map(u => {
    const newPassword = Math.random().toString(36).substring(2, 10);
    const hashedPassword = bcrypt.hashSync(newPassword, 10);
    dbRun('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, u.id]);
    return { ...u, password: newPassword };
  });
  
  res.json(usersWithPasswords);
});

// Reset database IDs (reindex) - owner only
app.post('/api/owner/reset-ids', auth, checkRole('owner'), (req, res) => {
  try {
    // Create new tables with clean IDs
    db.run(`
      CREATE TABLE IF NOT EXISTS users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT NOT NULL,
        balance INTEGER DEFAULT 0,
        class TEXT,
        subject TEXT,
        teacher_classes TEXT,
        profile_color TEXT DEFAULT '#667eea',
        profile_badges TEXT DEFAULT '[]',
        title TEXT,
        xp INTEGER DEFAULT 0,
        level INTEGER DEFAULT 1,
        profile_border TEXT,
        profile_background TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    // Copy users with new sequential IDs
    db.run(`
      INSERT INTO users_new (username, password, role, balance, class, subject, teacher_classes, profile_color, profile_badges, title, xp, level, profile_border, profile_background, created_at)
      SELECT username, password, role, balance, class, subject, teacher_classes, profile_color, profile_badges, title, xp, level, profile_border, profile_background, created_at
      FROM users
      ORDER BY 
        CASE 
          WHEN role = 'owner' THEN 0
          WHEN role = 'moderator' THEN 1
          WHEN role = 'teacher' THEN 2
          WHEN role = 'student' THEN 3
          ELSE 4
        END,
        id
    `);
    
    // Drop old tables
    db.run('DROP TABLE users');
    db.run('ALTER TABLE users_new RENAME TO users');
    
    // Recreate indexes
    db.run('CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)');
    db.run('CREATE INDEX IF NOT EXISTS idx_users_class ON users(class)');
    db.run('CREATE INDEX IF NOT EXISTS idx_users_balance ON users(balance DESC)');
    db.run('CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)');
    
    // Clear transactions and requests (they reference old IDs)
    db.run('DELETE FROM transactions');
    db.run('DELETE FROM requests');
    db.run('DELETE FROM grade_awards');
    db.run('DELETE FROM user_purchases');
    db.run('DELETE FROM user_progress');
    
    saveDatabase();
    
    res.json({ success: true, message: 'ID базы данных сброшены. Пользователи перенумерованы.' });
  } catch (err) {
    console.error('Error resetting IDs:', err);
    res.status(500).json({ error: 'Ошибка при сбросе ID: ' + err.message });
  }
});

