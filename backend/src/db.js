'use strict';
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL ||
    `postgres://${process.env.DB_USER || 'escola'}:${process.env.DB_PASSWORD || 'escola123'}@${process.env.DB_HOST || 'db'}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME || 'gestao_escolar'}`
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
  id SERIAL PRIMARY KEY, name VARCHAR(140) NOT NULL, email VARCHAR(180) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, role VARCHAR(20) NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW());
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('admin','director','secretary','teacher'));

CREATE TABLE IF NOT EXISTS classes(
  id SERIAL PRIMARY KEY, name VARCHAR(120) UNIQUE NOT NULL, year_level VARCHAR(20) NOT NULL,
  course VARCHAR(100), created_at TIMESTAMPTZ DEFAULT NOW());
ALTER TABLE classes ADD COLUMN IF NOT EXISTS option_name VARCHAR(100);
ALTER TABLE classes ADD COLUMN IF NOT EXISTS section VARCHAR(20);

CREATE TABLE IF NOT EXISTS subjects(id SERIAL PRIMARY KEY, name VARCHAR(100) UNIQUE NOT NULL, code VARCHAR(30));

CREATE TABLE IF NOT EXISTS students(
  id SERIAL PRIMARY KEY, full_name VARCHAR(160) NOT NULL, student_number VARCHAR(40) UNIQUE NOT NULL,
  class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL, gender VARCHAR(20));

CREATE TABLE IF NOT EXISTS teacher_assignments(
  id SERIAL PRIMARY KEY, teacher_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE, subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
  UNIQUE(teacher_id,class_id,subject_id));

CREATE TABLE IF NOT EXISTS grades(
  id SERIAL PRIMARY KEY, student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
  subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
  trimester SMALLINT NOT NULL DEFAULT 1 CHECK(trimester BETWEEN 1 AND 3),
  mac NUMERIC(4,2) CHECK(mac BETWEEN 0 AND 20), npp NUMERIC(4,2) CHECK(npp BETWEEN 0 AND 20), npt NUMERIC(4,2) CHECK(npt BETWEEN 0 AND 20),
  updated_by INTEGER REFERENCES users(id), updated_at TIMESTAMPTZ DEFAULT NOW());
ALTER TABLE grades ADD COLUMN IF NOT EXISTS trimester SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE grades ADD COLUMN IF NOT EXISTS updated_by INTEGER REFERENCES users(id);
ALTER TABLE grades ALTER COLUMN mac DROP NOT NULL;
ALTER TABLE grades ALTER COLUMN npp DROP NOT NULL;
ALTER TABLE grades ALTER COLUMN npt DROP NOT NULL;
ALTER TABLE grades DROP CONSTRAINT IF EXISTS grades_student_id_subject_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS grades_student_subject_trimester_uq ON grades(student_id,subject_id,trimester);

CREATE TABLE IF NOT EXISTS recursos(
  id SERIAL PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  score NUMERIC(4,2) NOT NULL CHECK(score BETWEEN 0 AND 20),
  updated_by INTEGER REFERENCES users(id), updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(student_id,subject_id));

CREATE TABLE IF NOT EXISTS grade_audit(
  id BIGSERIAL PRIMARY KEY, grade_id INTEGER, student_id INTEGER, subject_id INTEGER, trimester SMALLINT,
  old_values JSONB, new_values JSONB, changed_by INTEGER REFERENCES users(id), changed_at TIMESTAMPTZ DEFAULT NOW());

CREATE TABLE IF NOT EXISTS school_settings(
  id SMALLINT PRIMARY KEY CHECK(id=1),
  country_line VARCHAR(160) NOT NULL, province_line VARCHAR(160) NOT NULL, office_line VARCHAR(160) NOT NULL,
  school_name VARCHAR(200) NOT NULL, director_name VARCHAR(140) NOT NULL, director_title VARCHAR(80) NOT NULL DEFAULT 'O Director',
  academic_year VARCHAR(20) NOT NULL, pass_mark NUMERIC(4,2) NOT NULL DEFAULT 10, max_negatives SMALLINT NOT NULL DEFAULT 0,
  t1_open BOOLEAN NOT NULL DEFAULT TRUE, t2_open BOOLEAN NOT NULL DEFAULT TRUE, t3_open BOOLEAN NOT NULL DEFAULT TRUE,
  rec_open BOOLEAN NOT NULL DEFAULT TRUE, emblem TEXT);
INSERT INTO school_settings(id,country_line,province_line,office_line,school_name,director_name,director_title,academic_year)
VALUES(1,'REPÚBLICA DE ANGOLA','GOVERNO PROVINCIAL DE LUANDA','GABINETE PROVINCIAL DE LUANDA',
       'COMPLEXO ESCOLAR PRIVADO TRIUNFO','Mbengui Pedro','O Director','2026/2027')
ON CONFLICT (id) DO NOTHING;
`;

async function init() {
  await pool.query(SCHEMA);
  const email = (process.env.ADMIN_EMAIL || 'admin@sistema.local').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'AdminNotas2026!';
  const exists = await pool.query('SELECT id FROM users WHERE role=$1 LIMIT 1', ['admin']);
  if (!exists.rowCount) {
    const hash = await bcrypt.hash(password, 12);
    await pool.query('INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4)', ['Administrador', email, hash, 'admin']);
    console.log('Conta inicial de administrador criada:', email);
  }
}

module.exports = { pool, init };
