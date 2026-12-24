'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const PHASE_DURATION = {
  role_reveal: 6,
  night: 35,
  day_report: 6,
  discussion: 45,
  voting: 25
};

const ROLE_META = {
  seer: { name: 'Tiên Tri', team: 'village', aura: 'good', nightAction: 'target', desc: 'Soi vai trò 1 người mỗi đêm.' },
  aura_seer: { name: 'Aura Seer', team: 'village', aura: 'good', nightAction: 'target', desc: 'Soi aura Tốt / Ác / Khác.' },
  bodyguard: { name: 'Bảo Vệ', team: 'village', aura: 'good', nightAction: 'target', desc: 'Bảo vệ 1 người, chịu thay 1 đòn.' },
  doctor: { name: 'Bác Sĩ', team: 'village', aura: 'good', nightAction: 'target', desc: 'Cứu 1 người khỏi bị tấn công.' },
  witch: { name: 'Phù Thủy', team: 'village', aura: 'good', nightAction: 'witch', desc: 'Có 1 bình cứu và 1 bình độc.' },
  gunner: { name: 'Thợ Săn', team: 'village', aura: 'good', nightAction: 'none', desc: 'Có 2 viên đạn bắn ban ngày.' },
  mayor: { name: 'Thị Trưởng', team: 'village', aura: 'good', nightAction: 'none', desc: '1 lần lật bài tăng phiếu vote x2.' },
  medium: { name: 'Thầy Đồng', team: 'village', aura: 'good', nightAction: 'dead_target', desc: 'Hồi sinh 1 dân làng đã chết.' },
  detective: { name: 'Thám Tử', team: 'village', aura: 'good', nightAction: 'pair', desc: 'Kiểm tra 2 người có cùng phe không.' },
  villager: { name: 'Thường Dân', team: 'village', aura: 'good', nightAction: 'none', desc: 'Suy luận và bỏ phiếu treo cổ Sói.' },
  alpha_wolf: { name: 'Sói Alpha', team: 'wolf', aura: 'evil', nightAction: 'target', desc: 'Phiếu cắn ban đêm tính x2.' },
  wolf_seer: { name: 'Sói Tiên Tri', team: 'wolf', aura: 'evil', nightAction: 'target', desc: 'Soi vai trò của dân làng mỗi đêm.' },
  shadow_wolf: { name: 'Sói Bóng Tối', team: 'wolf', aura: 'evil', nightAction: 'none', desc: '1 lần ẩn phiếu & tăng phiếu ngày x2.' },
  werewolf: { name: 'Sói Thường', team: 'wolf', aura: 'evil', nightAction: 'target', desc: 'Chọn nạn nhân cùng bầy Sói.' },
  fool: { name: 'Kẻ Ngốc', team: 'solo', aura: 'unknown', nightAction: 'none', desc: 'Thắng ngay nếu bị dân làng treo cổ.' },
  serial_killer: { name: 'Sát Nhân', team: 'solo', aura: 'evil', nightAction: 'target', desc: 'Giết riêng 1 người mỗi đêm, kháng cắn thường.' }
};

const ROLE_SETS = {
  8: ['seer', 'doctor', 'witch', 'gunner', 'villager', 'alpha_wolf', 'werewolf', 'fool'],
  12: ['seer', 'aura_seer', 'bodyguard', 'doctor', 'witch', 'gunner', 'mayor', 'villager', 'alpha_wolf', 'wolf_seer', 'werewolf', 'fool'],
  16: [
    'seer', 'aura_seer', 'bodyguard', 'doctor', 'witch', 'gunner', 'mayor', 'medium', 'detective', 'villager',
    'alpha_wolf', 'wolf_seer', 'shadow_wolf', 'werewolf',
    'fool', 'serial_killer'
  ]
};

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STORE_PATH)) {
    fs.writeFileSync(STORE_PATH, JSON.stringify({ users: {}, sessions: {} }, null, 2));
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    parsed.users ||= {}; parsed.sessions ||= {};
    for (const user of Object.values(parsed.users)) {
      user.friends ||= []; user.incomingRequests ||= []; user.outgoingRequests ||= [];
      user.avatar = sanitizeAvatar(user.avatar);
      user.economy ||= { candy: 0, gems: 0, owned: ['male_base', 'female_base'], ownedParts: [], lastClaim: '' };
      user.stats ||= { games: 0, wins: 0, losses: 0, xp: 0 };
    }
    return parsed;
  } catch {
    return { users: {}, sessions: {} };
  }
}


const DEFAULT_AVATAR = { gender: 'male', skinId: 'sk_v37_31', skinTone: 'tone2', eyes: 'none', mouth: 'none', hair: 'none', top: 'none', bottom: 'none', outfit: 'none', acc: 'none', hat: 'none', wing: 'none', boots: 'none', mode: 'skin' };
const VALID_SKINS = ["male_base", "male_hunter", "male_royal", "male_winter", "male_mage", "female_base", "female_scholar", "female_royal", "female_wolf", "female_winter"];
const VALID_SKIN_TONES = ['tone1', 'tone2', 'tone3', 'tone4', 'tone5', 'tone6'];
let PARTS_CATALOG = [];
try {
  PARTS_CATALOG = JSON.parse(fs.readFileSync(path.join(__dirname, 'parts', 'catalog.json'), 'utf8'));
} catch {
  PARTS_CATALOG = [];
}
const PARTS_BY_ID = new Map(PARTS_CATALOG.map((p) => [p.id, p]));
const STARTER_PARTS = PARTS_CATALOG.filter((p) => p.starter || p.price === 0).map((p) => p.id);

const VIP_NAME_COLORS = {
  nc_rainbow: { id: 'nc_rainbow', name: 'Cầu Vồng RGB', price: 5000, type: 'nameColor' },
  nc_galaxy:  { id: 'nc_galaxy',  name: 'Thiên Hà Neon', price: 3200, type: 'nameColor' },
  nc_fire:    { id: 'nc_fire',    name: 'Hỏa Ngục', price: 2800, type: 'nameColor' },
  nc_cyber:   { id: 'nc_cyber',   name: 'Băng Giá Cyber', price: 2500, type: 'nameColor' },
  nc_custom:  { id: 'nc_custom',  name: 'Tự Phối Màu Custom RGB', price: 4500, type: 'nameColor' },
  nc_royal:   { id: 'nc_royal',   name: 'Hoàng Kim Đế Vương', price: 8800, type: 'nameColor' },
};
const VIP_FRAMES = {
fr_longvuong:   { id: 'fr_longvuong',   name: 'Long Vương RGB', price: 5500, type: 'frame' },
  fr_devuong:     { id: 'fr_devuong',     name: 'Đế Vương Hoàng Kim', price: 6500, type: 'frame' },
  fr_huyetnguyet: { id: 'fr_huyetnguyet', name: 'Huyết Nguyệt Ác Quỷ', price: 4800, type: 'frame' },
  fr_phuonghoang: { id: 'fr_phuonghoang', name: 'Phượng Hoàng Lửa', price: 4500, type: 'frame' },
  fr_bangtinh:    { id: 'fr_bangtinh',    name: 'Băng Tinh Tuyết', price: 3200, type: 'frame' },
  fr_taimeo:      { id: 'fr_taimeo',      name: 'Tai Mèo Sakura', price: 3600, type: 'frame' },
  fr_thienthan:   { id: 'fr_thienthan',   name: 'Thiên Thần Trắng', price: 5200, type: 'frame' },
  fr_holy:        { id: 'fr_holy',        name: 'Hồ Ly Chín Đuôi', price: 6000, type: 'frame' },
  // Legacy aliases
  fr_rainbow:     { id: 'fr_rainbow',     name: 'Long Vương RGB (Cũ)', price: 4200, type: 'frame' },
  fr_royal:       { id: 'fr_royal',       name: 'Đế Vương Hoàng Kim (Cũ)', price: 6500, type: 'frame' },
  fr_fire:        { id: 'fr_fire',        name: 'Phượng Hoàng Lửa (Cũ)', price: 2400, type: 'frame' },
  fr_cyber:       { id: 'fr_cyber',       name: 'Băng Tinh Tuyết (Cũ)', price: 2200, type: 'frame' },
  fr_v37_01: { id: 'fr_v37_01', name: 'Vô Địch Cánh Vàng', price: 6200, type: 'frame' },
  fr_v37_02: { id: 'fr_v37_02', name: 'Khiên Cyber Neon', price: 4800, type: 'frame' },
  fr_v37_03: { id: 'fr_v37_03', name: 'Vuốt Sói Dung Nham', price: 5400, type: 'frame' },
  fr_v37_04: { id: 'fr_v37_04', name: 'Kim Cương Băng Nanh', price: 4200, type: 'frame' },
  fr_v37_05: { id: 'fr_v37_05', name: 'Lục Giác Dơi Trăng', price: 4600, type: 'frame' },
  fr_v37_06: { id: 'fr_v37_06', name: 'Mãng Xà Cổ Ngữ', price: 5100, type: 'frame' },
  fr_v37_07: { id: 'fr_v37_07', name: 'Vòm Tinh Tú Ngân Hà', price: 5800, type: 'frame' },
  fr_v37_08: { id: 'fr_v37_08', name: 'Huyết Nguyệt Gai Sắt', price: 4900, type: 'frame' },
  fr_v37_09: { id: 'fr_v37_09', name: 'Ruy Băng Ngôi Sao', price: 3800, type: 'frame' },
  fr_v37_10: { id: 'fr_v37_10', name: 'Thiên Thần Cánh Trắng', price: 5600, type: 'frame' },
  fr_v37_11: { id: 'fr_v37_11', name: 'Đầu Lâu Bóng Tối', price: 4700, type: 'frame' },
  fr_v37_12: { id: 'fr_v37_12', name: 'La Bàn Cổ Đại', price: 3900, type: 'frame' }
};
const VIP_TITLES = {
  ti_denhat:      { id: 'ti_denhat',      name: 'Đệ Nhất', price: 7500, type: 'title' },
  ti_acquy:       { id: 'ti_acquy',       name: 'Ác Quỷ Đêm', price: 3800, type: 'title' },
  ti_chienthan:   { id: 'ti_chienthan',   name: 'Chiến Thần', price: 4000, type: 'title' },
  ti_huyenthoai:  { id: 'ti_huyenthoai',  name: 'Huyền Thoại', price: 5500, type: 'title' },
  ti_huyetnguyet: { id: 'ti_huyetnguyet', name: 'Vua Huyết Nguyệt', price: 4800, type: 'title' },
  ti_amanh:       { id: 'ti_amanh',       name: 'Ám Ảnh Đêm Đen', price: 3500, type: 'title' },
  ti_thosan:      { id: 'ti_thosan',      name: 'Thợ Săn Linh Hồn', price: 4200, type: 'title' },
  ti_batbai:      { id: 'ti_batbai',      name: 'Chiến Thần Bất Bại', price: 6200, type: 'title' },
  ti_thiensu:     { id: 'ti_thiensu',     name: 'Thiên Sứ Bóng Tối', price: 4600, type: 'title' },
  ti_hacde:       { id: 'ti_hacde',       name: 'Hắc Đế Anime', price: 8800, type: 'title' },
  ti_toithuong:   { id: 'ti_toithuong',   name: 'Ma Sói Tối Thượng', price: 9500, type: 'title' },
  ti_chuate:      { id: 'ti_chuate',      name: 'Chúa Tể Bóng Đêm', price: 7000, type: 'title' },
};
const VIP_AURAS = {
  au_haclong:     { id: 'au_haclong',     name: 'Hắc Long Lôi Đình', price: 4500, type: 'aura' },
  au_bachlong:    { id: 'au_bachlong',    name: 'Bạch Long Thiên Vũ', price: 4800, type: 'aura' },
  au_huyetnguyet: { id: 'au_huyetnguyet', name: 'Huyết Nguyệt Ma Sói', price: 4800, type: 'aura' },
  au_phuonghoang: { id: 'au_phuonghoang', name: 'Phượng Hoàng Hỏa', price: 4200, type: 'aura' },
  au_banggia:     { id: 'au_banggia',     name: 'Băng Tinh Tuyết', price: 3800, type: 'aura' },
  au_sakura:      { id: 'au_sakura',      name: 'Bão Hoa Anh Đào', price: 2800, type: 'aura' },
  au_buom:        { id: 'au_buom',        name: 'Bươm Bướm Tinh Linh', price: 3200, type: 'aura' },
  au_meonganha:   { id: 'au_meonganha',   name: 'Mèo Ngân Hà Cute', price: 3500, type: 'aura' },
  au_thienthan:   { id: 'au_thienthan',   name: 'Thiên Thần Ánh Sáng', price: 5500, type: 'aura' },
};
const VIP_PASS_PRICE = 3000;
const VIP_PASS_MS = 30 * 24 * 60 * 60 * 1000;
const VALID_STICKER_IDS = new Set(['stk_wf_hu_vui','stk_wf_cuoi_ra_nuoc_mat','stk_wf_tham_tu','stk_wf_soc','stk_wf_tuc_gian','stk_wf_yeu_thuong','stk_wf_buon_ngu','stk_wf_ngau_kinh_ram','stk_wf_khoc_nhe','stk_wf_co_vu','stk_wf_rinh_buico','stk_wf_like_vip','stk_rl_phu_thuy','stk_rl_tien_tri','stk_rl_tho_san','stk_rl_bao_ve','stk_rl_bac_si','stk_rl_trang_mau','stk_rl_vuong_mien','stk_rl_hon_ma','stk_rl_tim_tai_soi','stk_rl_dau_lau_tim','stk_rl_cao_lua','stk_rl_kiem_sao']);
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

const ENV_ADMIN_NAME = String(process.env.ADMIN_USERNAME || '').trim().toLowerCase();
const ENV_ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || 'dot31223@gmail.com').trim().toLowerCase();


// v44: Live Leaderboard TOP 1-3 badge helper across all 4 tabs (power, wins, streak, season)
const TOP_TAB_LABELS_V44 = { power: 'Cao Thủ', wins: 'Thắng Nhiều', streak: 'Chuỗi Thắng', season: 'Mùa Giải' };
function getUserTopBadgesAll(username) {
  if (!username) return [];
  const list = Object.values(users || {}).filter((u) => u && !u.banned);
  const tabs = [
    { key: 'power',  score: (u) => (u.stats && u.stats.points) || (u.stats && u.stats.wins * 100) || 0 },
    { key: 'wins',   score: (u) => (u.stats && u.stats.wins) || 0 },
    { key: 'streak', score: (u) => (u.stats && (u.stats.bestStreak || u.stats.streak)) || 0 },
    { key: 'season', score: (u) => (u.stats && (u.stats.seasonPoints || u.stats.points)) || 0 },
  ];
  const earned = [];
  for (const t of tabs) {
    const sorted = list.slice().sort((a, b) => t.score(b) - t.score(a));
    const idx = sorted.findIndex((u) => u.username === username);
    if (idx >= 0 && idx < 3 && t.score(sorted[idx]) > 0) {
      earned.push({ tab: t.key, rank: idx + 1, label: `TOP ${idx + 1} ${TOP_TAB_LABELS_V44[t.key]}` });
    }
  }
  earned.sort((a, b) => a.rank - b.rank);
  return earned;
}
function getUserTopBadge(username) {
  const all = getUserTopBadgesAll(username);
  return all.length ? all[0] : null;
}


// v46: Anti-spam chat & emote cooldown limiter (prevents lag/flooding Render server)
const _lastChatMap = new Map();
function checkChatCooldown(key, text, cooldownMs, dupMs) {
  const now = Date.now();
  const prev = _lastChatMap.get(key) || { ts: 0, text: '' };
  const wait = cooldownMs - (now - prev.ts);
  if (wait > 0) {
    return { ok: false, waitSec: Math.max(1, Math.ceil(wait / 1000)), reason: 'cooldown' };
  }
  if (dupMs && text && prev.text === text && (now - prev.ts) < dupMs) {
    return { ok: false, waitSec: Math.ceil((dupMs - (now - prev.ts)) / 1000), reason: 'dup' };
  }
  _lastChatMap.set(key, { ts: now, text: String(text || '') });
  return { ok: true };
}


// v47: Basic profanity filter & periodic memory cleanup for Render stability
const BAD_WORDS_V47 = ['đm', 'dm', 'dcm', 'đcm', 'vcl', 'vl', 'địt', 'dit', 'lồn', 'cặc', 'đéo', 'deo', 'buồi', 'đĩ'];
function filterBadWordsV47(text) {
  let out = String(text || '');
  for (const w of BAD_WORDS_V47) {
    const re = new RegExp('(^|\\s|[^\\p{L}\\p{N}])' + w + '(?=\\s|[^\\p{L}\\p{N}]|$)', 'giu');
    out = out.replace(re, (m, p1) => p1 + '***');
  }
  return out;
}
setInterval(() => {
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const [k, v] of _lastChatMap.entries()) {
    if (!v || v.ts < cutoff) _lastChatMap.delete(k);
  }
}, 10 * 60 * 1000);

function isAdminUser(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const uName = String(user.username || '').trim().toLowerCase();
  const uLogin = String(user.loginId || '').trim().toLowerCase();
  const uEmail = String(user.email || '').trim().toLowerCase();
  if (ENV_ADMIN_EMAIL && (uEmail === ENV_ADMIN_EMAIL || uLogin === ENV_ADMIN_EMAIL || uName === ENV_ADMIN_EMAIL)) return true;
  if (ENV_ADMIN_NAME && (uName === ENV_ADMIN_NAME || uLogin === ENV_ADMIN_NAME || uEmail === ENV_ADMIN_NAME)) return true;
  return false;
}

function unlockAllForUser(user) {
  const eco = ensureUserEconomy(user);
  const cos = ensureCosmetics(user);
  eco.owned = [...VALID_SKINS];
  eco.ownedParts = PARTS_CATALOG.map((p) => p.id);
  cos.ownedNameColors = Object.keys(VIP_NAME_COLORS);
  cos.ownedFrames = Object.keys(VIP_FRAMES);
  cos.ownedTitles = Object.keys(VIP_TITLES);
  cos.ownedAuras = Object.keys(VIP_AURAS);
  cos.vipUntil = Date.now() + 365 * 24 * 60 * 60 * 1000;
  return { eco, cos };
}

function requireAdmin(user) {
  if (!user || !isAdminUser(user)) {
    return false;
  }
  return true;
}

function ensureCosmetics(user) {
  user.cosmetics ||= { nameColor: 'none', customFrom: '#22d3ee', customTo: '#ec4899', customSpeed: 65, frame: 'none', title: 'none', aura: 'none', vipUntil: 0, ownedNameColors: [], ownedFrames: [], ownedTitles: [], ownedAuras: [] };
  if (!Array.isArray(user.cosmetics.ownedAuras)) user.cosmetics.ownedAuras = [];
  if (!user.cosmetics.aura) user.cosmetics.aura = 'none';
  if (!user.cosmetics.vipUntil) user.cosmetics.vipUntil = 0;
  if (!Array.isArray(user.cosmetics.ownedNameColors)) user.cosmetics.ownedNameColors = [];
  if (!Array.isArray(user.cosmetics.ownedFrames)) user.cosmetics.ownedFrames = [];
  if (!Array.isArray(user.cosmetics.ownedTitles)) user.cosmetics.ownedTitles = [];
  return user.cosmetics;
}

function ensureUserEconomy(user) {
  user.economy ||= { candy: 0, gems: 0, owned: ['male_base', 'female_base'], ownedParts: [...STARTER_PARTS], lastClaim: '' };
  if (!Array.isArray(user.economy.owned)) user.economy.owned = ['male_base', 'female_base'];
  if (!Array.isArray(user.economy.ownedParts)) user.economy.ownedParts = [...STARTER_PARTS];
  for (const sid of STARTER_PARTS) {
    if (!user.economy.ownedParts.includes(sid)) user.economy.ownedParts.push(sid);
  }
  return user.economy;
}

function sanitizePartId(val) {
  const s = typeof val === 'string' ? val.trim() : 'none';
  if (!s || s === 'none') return 'none';
  return PARTS_BY_ID.has(s) ? s : 'none';
}

function sanitizeAvatar(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const gender = src.gender === 'female' ? 'female' : (src.gender === 'male' ? 'male' : (String(src.skinId || '').startsWith('female') ? 'female' : 'male'));
  const rawSkin = String(src.skinId || '');
  const isFullSkinV52 = /^sk_(v37|top)_[a-z0-9_]+$/i.test(rawSkin);
  const skinId = isFullSkinV52 ? rawSkin : (VALID_SKINS.includes(rawSkin) ? rawSkin : 'sk_v37_31');
  const skinTone = VALID_SKIN_TONES.includes(src.skinTone) ? src.skinTone : 'tone2';
  const mode = (isFullSkinV52 || src.mode === 'skin') ? 'skin' : 'skin';
  return {
    gender,
    skinId,
    skinTone,
    mode,
    eyes: sanitizePartId(src.eyes),
    mouth: sanitizePartId(src.mouth),
    hair: sanitizePartId(src.hair),
    top: sanitizePartId(src.top),
    bottom: sanitizePartId(src.bottom),
    outfit: sanitizePartId(src.outfit),
    acc: sanitizePartId(src.acc),
    hat: sanitizePartId(src.hat),
    wing: sanitizePartId(src.wing),
    boots: sanitizePartId(src.boots),
  };
}

const store = ensureStore();
let saveTimer = null;

// === v59: OPTIONAL SUPABASE REST PERSISTENCE (ZERO EXTRA NPM PACKAGES) ===
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || '').trim();
let _sbSaveTimer = null;
let _sbSaving = false;
let _sbDirty = false;

async function loadStoreFromSupabase() {
  if (!SUPABASE_URL || !SUPABASE_KEY) return false;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/mso_kv?key=eq.store&select=value`, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`
      }
    });
    if (!res.ok) {
      console.warn('[Supabase] load failed:', res.status, await res.text());
      return false;
    }
    const rows = await res.json();
    if (Array.isArray(rows) && rows[0] && rows[0].value && typeof rows[0].value === 'object') {
      const val = rows[0].value;
      if (val.users && typeof val.users === 'object') store.users = val.users;
      if (val.sessions && typeof val.sessions === 'object') store.sessions = val.sessions;
      if (Array.isArray(val.topupRequests)) store.topupRequests = val.topupRequests;
      if (Array.isArray(val.giftcodes)) store.giftcodes = val.giftcodes;
      console.log(`[Supabase] Loaded ${Object.keys(store.users).length} users from DB!`);
      return true;
    }
    console.log('[Supabase] Connected (empty DB, ready to seed on first save).');
    return true;
  } catch (e) {
    console.warn('[Supabase] load error:', e && e.message ? e.message : e);
    return false;
  }
}

async function flushStoreToSupabase() {
  if (!SUPABASE_URL || !SUPABASE_KEY) return;
  if (_sbSaving) { _sbDirty = true; return; }
  _sbSaving = true;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/mso_kv?on_conflict=key`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify([{ key: 'store', value: store, updated_at: new Date().toISOString() }])
    });
    if (!res.ok) console.warn('[Supabase] save failed:', res.status);
  } catch (e) {
    console.warn('[Supabase] save error:', e && e.message ? e.message : e);
  } finally {
    _sbSaving = false;
    if (_sbDirty) { _sbDirty = false; scheduleSupabaseSave(); }
  }
}

function scheduleSupabaseSave() {
  if (!SUPABASE_URL || !SUPABASE_KEY) return;
  if (_sbSaveTimer) clearTimeout(_sbSaveTimer);
  _sbSaveTimer = setTimeout(() => { flushStoreToSupabase(); }, 800);
}

// === v61: SERVER-SIDE GIFTCODE SYSTEM ===
const DEFAULT_GIFTCODES_V61 = [
  { code: 'MASOINEW', candy: 500, gems: 50, maxUses: 0, usedCount: 0, desc: 'Quà Tân Thủ chào mừng bạn mới' },
  { code: 'HUYETNGUYET', candy: 300, gems: 100, maxUses: 0, usedCount: 0, desc: 'Code ra mắt giao diện Huyết Nguyệt' },
  { code: 'UPDATEV61', candy: 200, gems: 80, maxUses: 0, usedCount: 0, desc: 'Code mừng bản cập nhật v61' },
  { code: 'CHAOANH', candy: 1000, gems: 200, maxUses: 50, usedCount: 0, desc: 'Code đặc biệt (giới hạn 50 lượt)' }
];

function ensureGiftcodes() {
  if (!Array.isArray(store.giftcodes)) store.giftcodes = [];
  for (const def of DEFAULT_GIFTCODES_V61) {
    if (!store.giftcodes.some((g) => String(g.code || '').toUpperCase() === def.code)) {
      store.giftcodes.push(Object.assign({}, def));
    }
  }
  return store.giftcodes;
}

// === v59: IN-GAME INBOX / NOTIFICATIONS ===
function ensureInbox(user) {
  if (!user) return [];
  if (!Array.isArray(user.inbox)) user.inbox = [];
  return user.inbox;
}

function pushInbox(user, { title, body, type = 'info' } = {}) {
  if (!user) return null;
  const list = ensureInbox(user);
  const item = {
    id: 'msg_' + crypto.randomBytes(5).toString('hex'),
    title: sanitizeText(title || 'Thông báo', 80),
    body: sanitizeText(body || '', 300),
    type: String(type || 'info'),
    read: false,
    ts: Date.now()
  };
  list.unshift(item);
  if (list.length > 50) list.length = 50;
  persistStore();
  // Live push to online sockets
  const sids = userSockets.get(user.id);
  if (sids) {
    for (const sid of sids) io.to(sid).emit('inbox:new', item);
  }
  return item;
}

function persistStoreNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const tmp = STORE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, STORE_PATH);
  scheduleSupabaseSave();
}

function persistStore() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { persistStoreNow(); } catch {}
  }, 120);
}

function hashPassword(password, salt) {
  const realSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), realSalt, 64).toString('hex');
  return { salt: realSalt, hash };
}

function verifyPassword(password, salt, expectedHash) {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sanitizeText(str, maxLen) {
  return String(str || '').replace(/[<>]/g, '').trim().slice(0, maxLen);
}

function randomCode(len, alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return out;
}

function shuffle(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function generateTag(username) {
  const existing = Object.values(store.users).map((u) => u.tag.toLowerCase());
  for (let i = 0; i < 40; i++) {
    const candidate = `${username}#${String(crypto.randomInt(1000, 9999))}`;
    if (!existing.includes(candidate.toLowerCase())) return candidate;
  }
  return `${username}#${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function generateUniqueNumericId() {
  const existing = new Set(Object.values(store.users).map((u) => String(u.numericId || '')));
  for (let i = 0; i < 80; i++) {
    const candidate = String(crypto.randomInt(100000000, 1000000000));
    if (!existing.has(candidate)) return candidate;
  }
  return String(100000000 + (Date.now() % 900000000));
}

function ensureNumericId(user) {
  if (!user) return '';
  if (!/^\d{9}$/.test(String(user.numericId || ''))) {
    user.numericId = generateUniqueNumericId();
    try { persistStore(); } catch {}
  }
  return String(user.numericId);
}

function getUserByNumericId(val) {
  const needle = String(val || '').trim().replace(/^ID:?\s*/i, '');
  if (!/^\d{9}$/.test(needle)) return null;
  return Object.values(store.users).find((u) => String(u.numericId || '') === needle) || null;
}

function getUserById(userId) {
  return store.users[userId] || null;
}

function getUserByTag(tag) {
  const needle = String(tag || '').trim().toLowerCase();
  return Object.values(store.users).find((u) => u.tag.toLowerCase() === needle) || null;
}

function normalizeLoginKey(val) {
  return String(val || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function getUserByName(name) {
  const needle = normalizeLoginKey(name);
  if (!needle) return null;
  return Object.values(store.users).find((u) =>
    normalizeLoginKey(u.username) === needle ||
    (u.loginId && normalizeLoginKey(u.loginId) === needle)
  ) || null;
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  store.sessions[token] = userId;
  persistStore();
  return token;
}

function getPresence(userId) {
  const sockets = userSockets.get(userId);
  if (!sockets || sockets.size === 0) return 'offline';
  const roomCode = userRoom.get(userId);
  if (!roomCode) return 'online';
  const room = rooms.get(roomCode);
  if (!room) return 'online';
  return room.game ? 'in_game' : 'in_room';
}

function publicUserCard(user) {
  return {
    id: user.id,
    username: user.username,
    numericId: ensureNumericId(user),
    redeemedCodes: Array.isArray(user.redeemedCodes) ? [...user.redeemedCodes] : [],
    matchHistory: Array.isArray(user.matchHistory) ? user.matchHistory.slice(0, 10) : [],
    handle: user.handle || ('@' + String(user.username || 'user').toLowerCase().replace(/[^a-z0-9]/g, '')),
    tag: user.tag,
    status: getPresence(user.id)
  };
}

function buildFriendsPayload(userId) {
  const user = getUserById(userId);
  if (!user) return { friends: [], incoming: [], outgoing: [] };
  return {
    friends: (user.friends || []).map(getUserById).filter(Boolean).map(publicUserCard),
    incoming: (user.incomingRequests || []).map(getUserById).filter(Boolean).map(publicUserCard),
    outgoing: (user.outgoingRequests || []).map(getUserById).filter(Boolean).map(publicUserCard)
  };
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false }
});

app.use(express.static(__dirname));
const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || '').trim();
app.get('/api/auth/config', (_req, res) => {
  res.json({ googleClientId: GOOGLE_CLIENT_ID || '' });
});
app.get('/api/health', (_req, res) => res.json({ ok: true, rooms: rooms.size, players: userSockets.size }));
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const userSockets = new Map();
const userRoom = new Map();
const VALID_REGIONS = ['bac', 'hanoi', 'trung', 'danang', 'nam', 'hcm', 'cantho', 'global_intl'];
const globalChatHistory = [];
const regionChatHistory = Object.fromEntries(VALID_REGIONS.map((r) => [r, []]));
const rooms = new Map();

function emitToUser(userId, event, payload) {
  const set = userSockets.get(userId);
  if (!set) return;
  for (const sid of set) {
    io.to(sid).emit(event, payload);
  }
}

function notifyFriendsPresence(userId) {
  const user = getUserById(userId);
  if (!user) return;
  for (const fid of user.friends || []) {
    emitToUser(fid, 'friends:updated', buildFriendsPayload(fid));
  }
}

function publicRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    if (room.isPrivate) continue;
    list.push({
      code: room.code,
      name: room.name,
      maxPlayers: room.maxPlayers,
      playerCount: room.players.length,
      inGame: Boolean(room.game),
      hostName: room.players.find((p) => p.id === room.hostId)?.username || ''
    });
  }
  return list;
}

function broadcastRoomList() {
  io.emit('rooms:list', publicRoomList());
}

function roomSnapshot(room) {
  return {
    code: room.code,
    name: room.name,
    isPrivate: room.isPrivate,
    maxPlayers: room.maxPlayers,
    hostId: room.hostId,
    inGame: Boolean(room.game),
    players: room.players.map((p) => ({
      seat: p.seat,
      id: p.id,
      username: p.username,
      tag: p.tag,
    numericId: p.numericId || '',
      avatar: sanitizeAvatar(getUserById(p.id)?.avatar),
      connected: userSockets.has(p.id) && userSockets.get(p.id).size > 0
    }))
  };
}

function emitRoomState(room) {
  io.to(`room:${room.code}`).emit('room:state', roomSnapshot(room));
  broadcastRoomList();
}

function addSystemChat(room, text, channel = 'public') {
  const msg = {
    id: randomCode(8),
    channel,
    system: true,
    text,
    ts: Date.now()
  };
  if (room.game) room.game.chat.push(msg);
  if (channel === 'wolf' && room.game) {
    for (const p of room.game.players) {
      if (ROLE_META[p.role]?.team === 'wolf') emitToUser(p.id, 'game:chat', msg);
    }
  } else if (channel === 'dead' && room.game) {
    for (const p of room.game.players) {
      if (!p.alive) emitToUser(p.id, 'game:chat', msg);
    }
  } else {
    io.to(`room:${room.code}`).emit('game:chat', msg);
  }
}

function createRoom({ hostUser, name, maxPlayers, isPrivate }) {
  let code = randomCode(6);
  while (rooms.has(code)) code = randomCode(6);
  const size = [8, 12, 16].includes(Number(maxPlayers)) ? Number(maxPlayers) : 16;
  const room = {
    code,
    name: sanitizeText(name, 32) || `Phòng của ${hostUser.username}`,
    maxPlayers: size,
    isPrivate: Boolean(isPrivate),
    hostId: hostUser.id,
    players: [{
      seat: 1,
      id: hostUser.id,
      username: hostUser.username,
      tag: hostUser.tag
    }],
    game: null,
    timer: null
  };
  rooms.set(code, room);
  return room;
}

function removePlayerFromRoom(userId, socket) {
  const code = userRoom.get(userId);
  if (!code) return;
  const room = rooms.get(code);
  userRoom.delete(userId);
  if (socket) socket.leave(`room:${code}`);
  if (!room) return;

  if (room.game && room.game.phase !== 'end') {
    const gp = room.game.players.find((p) => p.id === userId);
    if (gp) { gp.connected = false; gp.alive = false; }
    room.players = room.players.filter((p) => p.id !== userId);
    if (room.hostId === userId && room.players.length) room.hostId = room.players[0].id;
    if (room.players.length === 0) {
      clearRoomTimer(room);
      rooms.delete(code);
      broadcastRoomList();
      notifyFriendsPresence(userId);
      return;
    }
    if (checkWinner(room)) {
      room.game.phase = 'end';
      clearRoomTimer(room);
      addSystemChat(room, room.game.winText);
      applyGameRewards(room);
    }
    emitGameStateForAll(room);
    broadcastRoomList();
    notifyFriendsPresence(userId);
    return;
  }

  if (room.game && room.game.phase === 'end') room.game = null;
  room.players = room.players.filter((p) => p.id !== userId);
  room.players.forEach((p, idx) => { p.seat = idx + 1; });

  if (room.players.length === 0) {
    clearRoomTimer(room);
    rooms.delete(code);
    broadcastRoomList();
  } else {
    if (room.hostId === userId) {
      room.hostId = room.players[0].id;
    }
    emitRoomState(room);
  }
  notifyFriendsPresence(userId);
}

function clearRoomTimer(room) {
  if (room.timer) {
    clearInterval(room.timer);
    room.timer = null;
  }
}

function buildRolePool(count) {
  const base = ROLE_SETS[count] || ROLE_SETS[16];
  if (count <= base.length) return shuffle(base.slice(0, count));
  const out = base.slice();
  while (out.length < count) out.push('villager');
  return shuffle(out);
}

function startGame(room) {
  const playerCount = room.players.length;
  const roles = buildRolePool(playerCount);
  const gamePlayers = room.players.map((p, i) => ({
    seat: i + 1,
    id: p.id,
    username: p.username,
    tag: p.tag,
    role: roles[i],
    alive: true,
    connected: userSockets.has(p.id) && userSockets.get(p.id).size > 0,
    revealed: false,
    bullets: roles[i] === 'gunner' ? 2 : 0,
    mayorUsed: false,
    shadowUsed: false,
    witchHeal: roles[i] === 'witch',
    witchPoison: roles[i] === 'witch',
    mediumRevive: roles[i] === 'medium',
    bgDamaged: false
  }));

  room.game = {
    phase: 'role_reveal',
    day: 1,
    timeLeft: PHASE_DURATION.role_reveal,
    winner: null,
    winText: '',
    players: gamePlayers,
    nightActions: {},
    votes: {},
    chat: [],
    lastDeaths: [],
    privateNotes: {},
    shadowActive: false
  };

  for (const p of gamePlayers) notifyFriendsPresence(p.id);
  addSystemChat(room, 'Trận đấu bắt đầu! Hãy kiểm tra vai trò bí mật của bạn.');
  emitGameStateForAll(room);
  broadcastRoomList();
  startPhaseTimer(room);
}

function buildGameStateForPlayer(room, viewerId) {
  const g = room.game;
  const viewer = g.players.find((p) => p.id === viewerId);
  const viewerTeam = viewer ? ROLE_META[viewer.role]?.team : null;
  const voteCounts = {};
  if (g.phase === 'voting' && !g.shadowActive) {
    for (const [voterId, targetSeat] of Object.entries(g.votes)) {
      if (!targetSeat) continue;
      const voter = g.players.find((p) => p.id === voterId && p.alive);
      if (!voter) continue;
      const weight = (voter.role === 'mayor' && voter.revealed) ? 2 : 1;
      voteCounts[targetSeat] = (voteCounts[targetSeat] || 0) + weight;
    }
  }

  return {
    roomCode: room.code,
    phase: g.phase,
    day: g.day,
    timeLeft: g.timeLeft,
    winner: g.winner,
    winText: g.winText,
    shadowActive: g.shadowActive,
    lastDeaths: g.lastDeaths,
    myId: viewerId,
    myRole: viewer ? viewer.role : null,
    myRoleMeta: viewer ? ROLE_META[viewer.role] : null,
    myResources: viewer ? {
      bullets: viewer.bullets,
      mayorUsed: viewer.mayorUsed,
      shadowUsed: viewer.shadowUsed,
      witchHeal: viewer.witchHeal,
      witchPoison: viewer.witchPoison,
      mediumRevive: viewer.mediumRevive
    } : null,
    myNightAction: g.nightActions[viewerId] || null,
    myVote: g.votes[viewerId] || null,
    players: g.players.map((p) => {
      const canSeeRole =
        p.id === viewerId ||
        !p.alive ||
        p.revealed ||
        g.phase === 'end' ||
        (viewerTeam === 'wolf' && ROLE_META[p.role]?.team === 'wolf');
      return {
        seat: p.seat,
        id: p.id,
        username: p.username,
        tag: p.tag,
        avatar: sanitizeAvatar(getUserById(p.id)?.avatar),
        alive: p.alive,
        connected: p.connected,
        revealed: p.revealed,
        role: canSeeRole ? p.role : null,
        roleName: canSeeRole ? ROLE_META[p.role]?.name : null,
        team: canSeeRole ? ROLE_META[p.role]?.team : null,
        votes: voteCounts[p.seat] || 0
      };
    })
  };
}

function emitGameStateForAll(room) {
  if (!room.game) return;
  for (const p of room.game.players) {
    emitToUser(p.id, 'game:state', buildGameStateForPlayer(room, p.id));
  }
}

function startPhaseTimer(room) {
  clearRoomTimer(room);
  room.timer = setInterval(() => {
    if (!room.game || room.game.phase === 'end') {
      clearRoomTimer(room);
      return;
    }
    room.game.timeLeft -= 1;
    if (room.game.timeLeft <= 0) {
      advancePhase(room);
    } else {
      io.to(`room:${room.code}`).emit('game:tick', {
        phase: room.game.phase,
        timeLeft: room.game.timeLeft
      });
    }
  }, 1000);
}

function checkWinner(room) {
  const g = room.game;
  const alive = g.players.filter((p) => p.alive);
  const wolves = alive.filter((p) => ROLE_META[p.role]?.team === 'wolf');
  const sks = alive.filter((p) => p.role === 'serial_killer');
  const others = alive.filter((p) => ROLE_META[p.role]?.team !== 'wolf' && p.role !== 'serial_killer');

  if (alive.length === 0) {
    g.winner = 'draw';
    g.winText = 'Không ai sống sót — Hòa!';
    return true;
  }
  if (sks.length > 0 && alive.length <= 2 && wolves.length === 0) {
    g.winner = 'serial_killer';
    g.winText = 'Sát Nhân (Serial Killer) giành chiến thắng!';
    return true;
  }
  if (wolves.length === 0 && sks.length === 0) {
    g.winner = 'village';
    g.winText = 'Phe Dân Làng giành chiến thắng!';
    return true;
  }
  if (wolves.length >= others.length && sks.length === 0) {
    g.winner = 'wolf';
    g.winText = 'Phe Ma Sói giành chiến thắng!';
    return true;
  }
  return false;
}

function resolveNight(room) {
  const g = room.game;
  const bySeat = (seat) => g.players.find((p) => p.seat === Number(seat));
  const deaths = [];
  const protectedSeats = new Set();
  const healedSeats = new Set();

  for (const p of g.players) {
    if (!p.alive) continue;
    const act = g.nightActions[p.id];
    if (!act) continue;
    if (p.role === 'bodyguard' && act.target) protectedSeats.add(Number(act.target));
    if (p.role === 'doctor' && act.target) healedSeats.add(Number(act.target));
  }

  for (const p of g.players) {
    if (!p.alive) continue;
    const act = g.nightActions[p.id];
    if (!act) continue;
    if (p.role === 'seer' && act.target) {
      const t = bySeat(act.target);
      if (t) emitToUser(p.id, 'game:notice', `Tiên Tri: #${t.seat} ${t.username} là ${ROLE_META[t.role].name}.`);
      emitToUser(p.id, 'game:seer_mark', { seat: t.seat, isWolf: ROLE_META[t.role].team === 'wolf', roleName: ROLE_META[t.role].name });
    }
    if (p.role === 'aura_seer' && act.target) {
      const t = bySeat(act.target);
      if (t) {
        const auraMap = { good: 'TỐT', evil: 'ÁC', unknown: 'KHÔNG RÕ' };
        emitToUser(p.id, 'game:notice', `Aura Seer: #${t.seat} ${t.username} có aura ${auraMap[ROLE_META[t.role].aura]}.`);
      }
    }
    if (p.role === 'wolf_seer' && act.target) {
      const t = bySeat(act.target);
      if (t) emitToUser(p.id, 'game:notice', `Sói Tiên Tri: #${t.seat} ${t.username} là ${ROLE_META[t.role].name}.`);
    }
    if (p.role === 'detective' && act.target && act.target2) {
      const a = bySeat(act.target);
      const b = bySeat(act.target2);
      if (a && b) {
        const same = ROLE_META[a.role].team === ROLE_META[b.role].team;
        emitToUser(p.id, 'game:notice', `Thám Tử: #${a.seat} và #${b.seat} ${same ? 'CÙNG PHE' : 'KHÁC PHE'}.`);
      }
    }
  }

  const wolfVotes = {};
  for (const p of g.players) {
    if (!p.alive || ROLE_META[p.role]?.team !== 'wolf') continue;
    const act = g.nightActions[p.id];
    if (!act || !act.target) continue;
    const weight = p.role === 'alpha_wolf' ? 2 : 1;
    wolfVotes[act.target] = (wolfVotes[act.target] || 0) + weight;
  }
  let wolfTargetSeat = null;
  let maxWolfVote = 0;
  for (const [seat, w] of Object.entries(wolfVotes)) {
    if (w > maxWolfVote) {
      maxWolfVote = w;
      wolfTargetSeat = Number(seat);
    }
  }

  const attacks = [];
  if (wolfTargetSeat) {
    const t = bySeat(wolfTargetSeat);
    if (t && t.alive && t.role !== 'serial_killer') attacks.push({ seat: t.seat, source: 'Sói cắn' });
  }
  for (const p of g.players) {
    if (!p.alive) continue;
    const act = g.nightActions[p.id];
    if (p.role === 'serial_killer' && act && act.target) {
      const t = bySeat(act.target);
      if (t && t.alive) attacks.push({ seat: t.seat, source: 'Sát Nhân' });
    }
    if (p.role === 'witch' && act) {
      if (act.witchMode === 'heal' && p.witchHeal && act.target) {
        healedSeats.add(Number(act.target));
        p.witchHeal = false;
      }
      if (act.witchMode === 'poison' && p.witchPoison && act.target) {
        const t = bySeat(act.target);
        if (t && t.alive) attacks.push({ seat: t.seat, source: 'Độc Phù Thủy' });
        p.witchPoison = false;
      }
    }
  }

  const killedIds = new Set();
  for (const atk of attacks) {
    const target = bySeat(atk.seat);
    if (!target || !target.alive || killedIds.has(target.id)) continue;
    if (healedSeats.has(target.seat)) continue;
    if (protectedSeats.has(target.seat) && atk.source !== 'Độc Phù Thủy') {
      const guard = g.players.find((p) => p.alive && p.role === 'bodyguard' && Number(g.nightActions[p.id]?.target) === target.seat);
      if (guard) {
        if (!guard.bgDamaged) {
          guard.bgDamaged = true;
          emitToUser(guard.id, 'game:notice', 'Bạn đã đỡ thay 1 đòn tấn công!');
          continue;
        }
        killedIds.add(guard.id);
        deaths.push({ seat: guard.seat, username: guard.username, roleName: ROLE_META[guard.role].name, reason: 'Hy sinh bảo vệ' });
        continue;
      }
    }
    killedIds.add(target.id);
    deaths.push({ seat: target.seat, username: target.username, roleName: ROLE_META[target.role].name, reason: atk.source });
  }

  for (const id of killedIds) {
    const p = g.players.find((x) => x.id === id);
    if (p) p.alive = false;
  }

  for (const p of g.players) {
    if (!p.alive || p.role !== 'medium' || !p.mediumRevive) continue;
    const act = g.nightActions[p.id];
    if (act && act.target) {
      const deadP = bySeat(act.target);
      if (deadP && !deadP.alive && ROLE_META[deadP.role]?.team === 'village') {
        deadP.alive = true;
        p.mediumRevive = false;
        addSystemChat(room, `Thầy Đồng đã hồi sinh #${deadP.seat} ${deadP.username}!`);
      }
    }
  }

  g.lastDeaths = deaths;
  g.nightActions = {};
  if (deaths.length === 0) {
    addSystemChat(room, `Trời sáng (Ngày ${g.day}): Đêm qua bình yên, không ai tử vong.`);
  } else {
    const summary = deaths.map((d) => `#${d.seat} ${d.username} (${d.roleName} - ${d.reason})`).join(', ');
    addSystemChat(room, `Trời sáng (Ngày ${g.day}): Đã tử vong — ${summary}.`);
  }
}

function resolveVoting(room) {
  const g = room.game;
  const tally = {};
  for (const [voterId, targetSeat] of Object.entries(g.votes)) {
    if (!targetSeat) continue;
    const voter = g.players.find((p) => p.id === voterId && p.alive);
    if (!voter) continue;
    const weight = (voter.role === 'mayor' && voter.revealed) ? 2 : 1;
    tally[targetSeat] = (tally[targetSeat] || 0) + weight;
  }

  let topSeat = null;
  let topCount = 0;
  let tie = false;
  for (const [seat, cnt] of Object.entries(tally)) {
    if (cnt > topCount) {
      topCount = cnt;
      topSeat = Number(seat);
      tie = false;
    } else if (cnt === topCount) {
      tie = true;
    }
  }

  g.votes = {};
  g.shadowActive = false;

  if (!topSeat || tie) {
    addSystemChat(room, 'Kết quả bỏ phiếu: Hòa hoặc bỏ qua — không ai bị treo cổ.');
    return false;
  }

  const target = g.players.find((p) => p.seat === topSeat && p.alive);
  if (!target) return false;
  target.alive = false;
  addSystemChat(room, `Dân làng đã treo cổ #${target.seat} ${target.username} (${ROLE_META[target.role].name}).`);
  // v62: 20s Last Words (Di ngôn) broadcast
  g.lastWords = { userId: target.id, username: target.username, seat: target.seat, until: Date.now() + 20000 };
  addSystemChat(room, `🗣️ #${target.seat} ${target.username} có 20 giây Di ngôn cuối cùng trước khi im lặng!`);
  io.to(`room:${room.code}`).emit('game:last_words', { userId: target.id, username: target.username, seat: target.seat, seconds: 20 });

  if (target.role === 'fool') {
    g.winner = 'fool';
    g.winText = `Kẻ Ngốc (#${target.seat} ${target.username}) bị treo cổ và THẮNG NGAY!`;
    return true;
  }
  return false;
}

function advancePhase(room) {
  const g = room.game;
  if (!g || g.phase === 'end') return;

  if (g.phase === 'role_reveal') {
    g.phase = 'night';
    g.timeLeft = PHASE_DURATION.night;
    addSystemChat(room, `Đêm ${g.day} buông xuống. Các vai trò hãy thực hiện kỹ năng.`);
  } else if (g.phase === 'night') {
    resolveNight(room);
    if (checkWinner(room)) {
      g.phase = 'end';
      clearRoomTimer(room);
      addSystemChat(room, g.winText);
      applyGameRewards(room);
    } else {
      g.phase = 'day_report';
      g.timeLeft = PHASE_DURATION.day_report;
    }
  } else if (g.phase === 'day_report') {
    g.phase = 'discussion';
    g.timeLeft = PHASE_DURATION.discussion;
    addSystemChat(room, 'Bắt đầu thảo luận ban ngày.');
  } else if (g.phase === 'discussion') {
    g.phase = 'voting';
    g.timeLeft = PHASE_DURATION.voting;
    addSystemChat(room, 'Bắt đầu bỏ phiếu treo cổ!');
  } else if (g.phase === 'voting') {
    const foolWon = resolveVoting(room);
    if (foolWon || checkWinner(room)) {
      g.phase = 'end';
      clearRoomTimer(room);
      addSystemChat(room, g.winText);
      applyGameRewards(room);
    } else {
      g.day += 1;
      g.phase = 'night';
      g.timeLeft = PHASE_DURATION.night;
      addSystemChat(room, `Đêm ${g.day} buông xuống.`);
    }
  }

  emitGameStateForAll(room);
  broadcastRoomList();
}

function buildProfile(user) {
  const eco = ensureUserEconomy(user);
  const cos = ensureCosmetics(user);
  user.stats ||= { games: 0, wins: 0, losses: 0, xp: 0 };
  return {
    id: user.id,
    username: user.username,
    tag: user.tag,
    isAdmin: isAdminUser(user),
    topBadge: getUserTopBadge(user.username),
    topBadges: getUserTopBadgesAll(user.username),
    avatar: sanitizeAvatar(user.avatar),
    economy: {
      candy: eco.candy || 0,
      gems: eco.gems || 0,
      owned: [...eco.owned],
      ownedParts: [...eco.ownedParts],
      lastClaim: eco.lastClaim || '',
    },
    cosmetics: {
      nameColor: cos.nameColor || 'none',
      customFrom: cos.customFrom || '#22d3ee',
      customTo: cos.customTo || '#ec4899',
      customSpeed: cos.customSpeed || 65,
      frame: cos.frame || 'none',
      title: cos.title || 'none',
      ownedNameColors: [...cos.ownedNameColors],
      ownedFrames: [...cos.ownedFrames],
      ownedTitles: [...cos.ownedTitles],
    },
    stats: user.stats
  };
}

function publicLeaderboard() {
  return Object.values(store.users)
    .sort((a, b) => ((b.stats?.xp || 0) - (a.stats?.xp || 0)) || ((b.stats?.wins || 0) - (a.stats?.wins || 0)))
    .slice(0, 20)
    .map((u, i) => ({ rank: i + 1, username: u.username, tag: u.tag, level: Math.floor((u.stats?.xp || 0) / 100) + 1, xp: u.stats?.xp || 0, wins: u.stats?.wins || 0,
      games: u.stats?.games || 0,
      avatar: sanitizeAvatar(u.avatar),
      cosmetics: ensureCosmetics(u), games: u.stats?.games || 0 }));
}

function applyGameRewards(room) {
  const g = room.game;
  if (!g || g.rewardsApplied) return;
  g.rewardsApplied = true;
  for (const player of g.players) {
    const user = getUserById(player.id);
    if (!user) continue;
    user.stats ||= { games: 0, wins: 0, losses: 0, xp: 0 };
    user.economy ||= { candy: 0, gems: 0, owned: ['male_base', 'female_base'], lastClaim: '' };
    user.stats.games += 1;
    if (!Array.isArray(user.matchHistory)) user.matchHistory = [];
    const _mhRoleName = (ROLE_META[player.role] && ROLE_META[player.role].name) || player.role;
    const _mhWin = g.winner === 'draw' ? 'draw'
      : ((g.winner === 'village' && ROLE_META[player.role]?.team === 'village') ||
         (g.winner === 'wolf' && ROLE_META[player.role]?.team === 'wolf') ||
         (g.winner === 'fool' && player.role === 'fool') ||
         (g.winner === 'serial_killer' && player.role === 'serial_killer')) ? 'win' : 'loss';
    user.matchHistory.unshift({
      role: _mhRoleName,
      result: _mhWin,
      players: g.players.length,
      ts: Date.now()
    });
    if (user.matchHistory.length > 10) user.matchHistory.length = 10;
    const team = ROLE_META[player.role]?.team;
    const won = g.winner === 'draw' ? false :
      (g.winner === 'village' && team === 'village') ||
      (g.winner === 'wolf' && team === 'wolf') ||
      (g.winner === 'serial_killer' && player.role === 'serial_killer') ||
      (g.winner === 'fool' && player.role === 'fool');
    const rewardVip = (ensureCosmetics(user).vipUntil || 0) > Date.now() || isAdminUser(user);
    const rewardMult = rewardVip ? 1.2 : 1;
    const bonusCandy = Math.round((won ? 15 : 5) * rewardMult);
    const bonusXp = Math.round((won ? 30 : 10) * rewardMult);
    if (won) { user.stats.wins += 1; } else { user.stats.losses += 1; }
    user.economy.candy += bonusCandy;
    user.stats.xp += bonusXp;
  }
  persistStoreNow();
  for (const player of g.players) {
    const user = getUserById(player.id);
    if (user) emitToUser(user.id, 'profile:state', buildProfile(user));
  }
  io.emit('leaderboard:data', publicLeaderboard());
}

io.on('connection', (socket) => {
  let authedUserId = null;

  function requireAuth() {
    if (!authedUserId) {
      socket.emit('toast', { type: 'error', text: 'Vui lòng đăng nhập trước.' });
      return null;
    }
    return getUserById(authedUserId);
  }

  function bindUser(user, token) {
    authedUserId = user.id;
    user.economy ||= { candy: 0, gems: 0, owned: ['male_base', 'female_base'], lastClaim: '' };
    user.stats ||= { games: 0, wins: 0, losses: 0, xp: 0 };
    if (!userSockets.has(user.id)) userSockets.set(user.id, new Set());
    userSockets.get(user.id).add(socket.id);
    socket.emit('auth:ok', {
      token,
      user: { id: user.id, username: user.username, tag: user.tag, avatar: sanitizeAvatar(user.avatar) }
    });
    socket.emit('friends:updated', buildFriendsPayload(user.id));
    socket.emit('rooms:list', publicRoomList());
    socket.emit('profile:state', buildProfile(user));
    const activeRoomCode = userRoom.get(user.id);
    const activeRoom = activeRoomCode && rooms.get(activeRoomCode);
    if (activeRoom) {
      socket.join(`room:${activeRoom.code}`);
      if (activeRoom.game) {
        const gp = activeRoom.game.players.find((p) => p.id === user.id);
        if (gp) gp.connected = true;
        emitGameStateForAll(activeRoom);
      } else socket.emit('room:state', roomSnapshot(activeRoom));
    }
    notifyFriendsPresence(user.id);
  }

  socket.on('auth:register', ({ username, password }) => {
    let rawLogin = sanitizeText(username, 64).trim();
    // Allow leading @handle format; strip leading @ for validation
    const stripped = rawLogin.replace(/^@+/, '');
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawLogin) && rawLogin.toLowerCase() === String(process.env.ADMIN_EMAIL || 'dot31223@gmail.com').trim().toLowerCase();
    if (!isEmail) {
      if (!/^[a-zA-Z0-9]{3,20}$/.test(stripped)) {
        return socket.emit('auth:error', 'Tên tài khoản chỉ gồm chữ cái không dấu & số (3–20 ký tự), không dấu cách hay ký tự đặc biệt. Hệ thống tự thêm @ ở đầu!');
      }
    }
    const cleanHandle = isEmail ? rawLogin.split('@')[0].replace(/[^a-zA-Z0-9]/g, '').toLowerCase() : stripped.toLowerCase();
    const handle = '@' + cleanHandle;
    const displayName = isEmail ? cleanHandle : stripped;
    const loginId = normalizeLoginKey(isEmail ? rawLogin : handle);
    const cleanPass = String(password || '').trim();
    if (cleanPass.length < 6) {
      return socket.emit('auth:error', 'Mật khẩu cần tối thiểu 6 ký tự.');
    }
    // Enforce strict unique name & @handle across ALL accounts
    const dup = Object.values(store.users).find((u) => {
      const uh = String(u.handle || '').toLowerCase();
      const un = String(u.username || '').toLowerCase();
      const ul = String(u.loginId || '').toLowerCase();
      return uh === handle || un === displayName.toLowerCase() || ul === loginId || ul === stripped.toLowerCase();
    });
    if (dup) {
      return socket.emit('auth:error', `Tên ${handle} đã có người dùng. Hãy chọn tên khác!`);
    }
    const id = 'u_' + crypto.randomBytes(8).toString('hex');
    const { salt, hash } = hashPassword(cleanPass);
    const user = {
      id,
      loginId,
      handle,
      username: displayName,
      nickname: displayName,
      numericId: generateUniqueNumericId(),
      tag: generateTag(displayName),
      salt,
      passwordHash: hash,
      friends: [],
      incomingRequests: [],
      outgoingRequests: [],
      avatar: Object.assign({}, DEFAULT_AVATAR, { mode: 'skin', skinId: 'sk_v37_31' }),
      economy: { candy: 0, gems: 0, owned: ['sk_v37_31'], lastClaim: '' },
      stats: { games: 0, wins: 0, losses: 0, xp: 0 }
    };
    store.users[id] = user;
    const token = createSession(id);
    persistStore();
    bindUser(user, token);
  });

  socket.on('profile:update_nickname', ({ nickname } = {}) => {
    const user = requireAuth();
    if (!user) return;
    const cleanNick = sanitizeText(nickname, 24).replace(/\s+/g, ' ').trim();
    if (cleanNick.length < 2 || cleanNick.length > 20) {
      return socket.emit('toast', { type: 'error', text: 'Biệt danh cần từ 2 đến 20 ký tự.' });
    }
    if (!/^[\p{L}\p{N} ]+$/u.test(cleanNick)) {
      return socket.emit('toast', { type: 'error', text: 'Biệt danh không được chứa ký tự đặc biệt!' });
    }
    const lower = cleanNick.toLowerCase();
    const dup = Object.values(store.users).find((u) => {
      if (u.id === user.id) return false;
      return String(u.username || '').toLowerCase() === lower || String(u.handle || '').toLowerCase() === '@' + lower.replace(/\s+/g, '');
    });
    if (dup) {
      return socket.emit('toast', { type: 'error', text: `Biệt danh "${cleanNick}" đã có người sử dụng!` });
    }
    user.username = cleanNick;
    user.nickname = cleanNick;
    persistStore();
    socket.emit('profile:state', buildProfile(user));
    socket.emit('toast', { type: 'success', text: `Đã đổi biệt danh thành "${cleanNick}"!` });
  });

  socket.on('auth:login', ({ username, password }) => {
    const rawLogin = sanitizeText(username, 64).replace(/\s+/g, ' ').trim();
    const cleanPass = String(password || '').trim();
    if (!rawLogin || !cleanPass) {
      return socket.emit('auth:error', 'Vui lòng nhập đủ tài khoản và mật khẩu.');
    }
    const rawNoAt = rawLogin.replace(/^@+/, '').toLowerCase();
    const user = getUserByTag(rawLogin) || getUserByName(rawLogin) || Object.values(store.users).find((u) => {
      const uh = String(u.handle || '').toLowerCase();
      return uh === rawLogin.toLowerCase() || uh === '@' + rawNoAt || String(u.username || '').toLowerCase() === rawNoAt;
    });
    if (!user) {
      return socket.emit('auth:error', 'Không tìm thấy tài khoản này (có thể máy chủ vừa khởi động lại). Hãy bấm tab Đăng ký để tạo lại.');
    }
    if (user.banned) {
      return socket.emit('auth:error', 'Tài khoản này đã bị khóa bởi Admin.');
    }
    if (!verifyPassword(cleanPass, user.salt, user.passwordHash)) {
      return socket.emit('auth:error', 'Sai mật khẩu. Vui lòng kiểm tra lại.');
    }
    const token = createSession(user.id);
    bindUser(user, token);
  });

  socket.on('auth:google', async ({ credential } = {}) => {
    try {
      if (!GOOGLE_CLIENT_ID) {
        return socket.emit('auth:error', 'Admin chưa cấu hình GOOGLE_CLIENT_ID trên Render. Tạm thời dùng tài khoản @tên + mật khẩu nhé!');
      }
      const tokenStr = String(credential || '').trim();
      if (!tokenStr || tokenStr.length < 20) {
        return socket.emit('auth:error', 'Thiếu mã xác thực Google. Vui lòng thử lại.');
      }
      const resp = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tokenStr));
      if (!resp.ok) {
        return socket.emit('auth:error', 'Xác thực Google thất bại hoặc token đã hết hạn. Vui lòng bấm đăng nhập lại.');
      }
      const payload = await resp.json();
      if (!payload || payload.aud !== GOOGLE_CLIENT_ID) {
        return socket.emit('auth:error', 'GOOGLE_CLIENT_ID không khớp với token đăng nhập.');
      }
      const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
      if (!emailVerified || !payload.email || !payload.sub) {
        return socket.emit('auth:error', 'Tài khoản Google chưa xác minh email.');
      }
      const emailLower = String(payload.email).trim().toLowerCase();
      const sub = String(payload.sub).trim();

      // Match existing account by googleSub or email (preserves Admin & existing progress)
      let user = Object.values(store.users).find((u) =>
        (u.googleSub && u.googleSub === sub) ||
        String(u.email || '').toLowerCase() === emailLower ||
        String(u.loginId || '').toLowerCase() === emailLower
      );

      if (user) {
        if (user.banned) {
          return socket.emit('auth:error', 'Tài khoản này đã bị khóa bởi Admin.');
        }
        user.googleSub = sub;
        user.email = emailLower;
        if (payload.picture && !user.picture) user.picture = String(payload.picture);
        persistStore();
      } else {
        // Generate clean unique @handle (alphanumeric only) & display nickname
        let baseHandle = emailLower.split('@')[0].replace(/[^a-z0-9]/g, '').slice(0, 16) || 'player';
        if (baseHandle.length < 3) baseHandle = baseHandle + '123';
        let cleanHandle = baseHandle;
        let tries = 0;
        while (Object.values(store.users).some((u) => String(u.handle || '').toLowerCase() === '@' + cleanHandle || String(u.username || '').toLowerCase() === cleanHandle)) {
          tries += 1;
          cleanHandle = baseHandle.slice(0, 14) + String(Math.floor(100 + Math.random() * 899));
          if (tries > 20) break;
        }
        const displayNick = sanitizeText(payload.name || cleanHandle, 20).replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim() || cleanHandle;
        const id = 'u_' + crypto.randomBytes(8).toString('hex');
        const { salt, hash } = hashPassword(crypto.randomBytes(16).toString('hex'));
        user = {
          id,
          loginId: emailLower,
          email: emailLower,
          googleSub: sub,
          picture: String(payload.picture || ''),
          handle: '@' + cleanHandle,
          username: displayNick.length >= 2 ? displayNick : cleanHandle,
          nickname: displayNick.length >= 2 ? displayNick : cleanHandle,
          numericId: generateUniqueNumericId(),
          tag: generateTag(cleanHandle),
          salt,
          passwordHash: hash,
          friends: [],
          incomingRequests: [],
          outgoingRequests: [],
          avatar: Object.assign({}, DEFAULT_AVATAR, { mode: 'skin', skinId: 'sk_v37_31' }),
          economy: { candy: 0, gems: 0, owned: ['sk_v37_31'], lastClaim: '' },
          stats: { games: 0, wins: 0, losses: 0, xp: 0 }
        };
        store.users[id] = user;
        persistStore();
      }
      const sessionToken = createSession(user.id);
      bindUser(user, sessionToken);
    } catch (err) {
      console.error('auth:google error:', err && err.message ? err.message : err);
      socket.emit('auth:error', 'Không thể kết nối xác thực Google lúc này. Vui lòng thử lại!');
    }
  });

  socket.on('auth:resume', ({ token }) => {
    const uid = token && store.sessions[token];
    const user = uid && getUserById(uid);
    if (!user) return socket.emit('auth:expired');
    bindUser(user, token);
  });

  socket.on('auth:logout', ({ token }) => {
    if (token && store.sessions[token]) {
      delete store.sessions[token];
      persistStore();
    }
    if (authedUserId) {
      removePlayerFromRoom(authedUserId, socket);
      const set = userSockets.get(authedUserId);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) userSockets.delete(authedUserId);
      }
      notifyFriendsPresence(authedUserId);
      authedUserId = null;
    }
  });

  socket.on('profile:get', () => {
    const user = requireAuth();
    if (user) socket.emit('profile:state', buildProfile(user));
  });

  socket.on('leaderboard:get', () => socket.emit('leaderboard:data', publicLeaderboard()));

  socket.on('economy:claim', () => {
    const user = requireAuth();
    if (!user) return;
    user.economy ||= { candy: 0, gems: 0, owned: ['male_base', 'female_base'], lastClaim: '' };
    const today = new Date().toISOString().slice(0, 10);
    if (user.economy.lastClaim === today) return socket.emit('toast', { type: 'error', text: 'Bạn đã nhận quà hôm nay rồi.' });
    user.economy.candy += 50;
    user.economy.gems += 10;
    user.economy.lastClaim = today;
    persistStore();
    socket.emit('profile:state', buildProfile(user));
    socket.emit('toast', { type: 'success', text: 'Đã nhận +50 Kẹo và +10 Kim cương!' });
  });

  socket.on('shop:purchase', ({ skinId }) => {
    const user = requireAuth();
    if (!user) return;
    if (!VALID_SKINS.includes(skinId)) return socket.emit('toast', { type: 'error', text: 'Skin không hợp lệ.' });
    user.economy ||= { candy: 0, gems: 0, owned: ['male_base', 'female_base'], lastClaim: '' };
    if (user.economy.owned.includes(skinId)) return socket.emit('toast', { type: 'info', text: 'Bạn đã sở hữu skin này.' });
    const price = skinId.includes('royal') ? 40 : 20;
    if (user.economy.candy < price) return socket.emit('toast', { type: 'error', text: 'Không đủ Kẹo để mua skin.' });
    user.economy.candy -= price;
    user.economy.owned.push(skinId);
    persistStore();
    socket.emit('profile:state', buildProfile(user));
    socket.emit('toast', { type: 'success', text: 'Mở khóa skin thành công!' });
  });

  socket.on('shop:buyVip', () => {
    const user = requireAuth();
    if (!user) return;
    const eco = ensureUserEconomy(user);
    const cos = ensureCosmetics(user);
    if ((eco.gems || 0) < VIP_PASS_PRICE) return socket.emit('toast', { type: 'error', text: `Không đủ Kim cương (cần ${VIP_PASS_PRICE.toLocaleString('vi-VN')} 💎).` });
    eco.gems -= VIP_PASS_PRICE;
    const base = Math.max(Date.now(), cos.vipUntil || 0);
    cos.vipUntil = base + VIP_PASS_MS;
    persistStoreNow();
    socket.emit('profile:state', buildProfile(user));
    socket.emit('toast', { type: 'success', text: '👑 Đã kích hoạt Thành Viên VIP 30 ngày (+20% EXP & +20% Kẹo)!' });
  });

  socket.on('shop:buyCosmetic', ({ kind, itemId }) => {
    const user = requireAuth();
    if (!user) return;
    const eco = ensureUserEconomy(user);
    const cos = ensureCosmetics(user);
    const map = kind === 'nameColor' ? VIP_NAME_COLORS : kind === 'frame' ? VIP_FRAMES : kind === 'title' ? VIP_TITLES : kind === 'aura' ? VIP_AURAS : null;
    const ownArr = kind === 'nameColor' ? cos.ownedNameColors : kind === 'frame' ? cos.ownedFrames : kind === 'title' ? cos.ownedTitles : kind === 'aura' ? cos.ownedAuras : null;
    const item = map ? map[itemId] : null;
    if (!item || !ownArr) return socket.emit('toast', { type: 'error', text: 'Vật phẩm VIP không hợp lệ.' });
    if (ownArr.includes(itemId)) return socket.emit('toast', { type: 'info', text: 'Bạn đã sở hữu vật phẩm này.' });
    if ((eco.gems || 0) < item.price) return socket.emit('toast', { type: 'error', text: `Không đủ Kim cương (cần ${item.price.toLocaleString('vi-VN')} 💎).` });
    eco.gems -= item.price;
    ownArr.push(itemId);
    if (kind === 'nameColor') cos.nameColor = itemId;
    if (kind === 'frame') cos.frame = itemId;
    if (kind === 'title') cos.title = itemId;
    if (kind === 'aura') cos.aura = itemId;
    persistStore();
    socket.emit('profile:state', buildProfile(user));
    socket.emit('toast', { type: 'success', text: `Đã mở khóa "${item.name}"!` });
  });

  socket.on('cosmetics:equip', (payload) => {
    const user = requireAuth();
    if (!user) return;
    const cos = ensureCosmetics(user);
    const p = payload && typeof payload === 'object' ? payload : {};
    if (typeof p.nameColor === 'string') {
      cos.nameColor = (p.nameColor === 'none' || cos.ownedNameColors.includes(p.nameColor)) ? p.nameColor : cos.nameColor;
    }
    if (typeof p.frame === 'string') {
      cos.frame = (p.frame === 'none' || cos.ownedFrames.includes(p.frame)) ? p.frame : cos.frame;
    }
    if (typeof p.title === 'string') {
      cos.title = (p.title === 'none' || cos.ownedTitles.includes(p.title)) ? p.title : cos.title;
    }
    if (typeof p.aura === 'string') {
      cos.aura = (p.aura === 'none' || cos.ownedAuras.includes(p.aura)) ? p.aura : cos.aura;
    }
    if (typeof p.customFrom === 'string' && HEX_RE.test(p.customFrom)) cos.customFrom = p.customFrom;
    if (typeof p.customTo === 'string' && HEX_RE.test(p.customTo)) cos.customTo = p.customTo;
    if (typeof p.customSpeed === 'number' && Number.isFinite(p.customSpeed)) cos.customSpeed = Math.max(10, Math.min(100, Math.round(p.customSpeed)));
    persistStore();
    socket.emit('profile:state', buildProfile(user));
    socket.emit('toast', { type: 'success', text: 'Đã cập nhật hiệu ứng VIP!' });
  });

  socket.on('shop:buyPart', ({ partId }) => {
    const user = requireAuth();
    if (!user) return;
    const part = PARTS_BY_ID.get(partId);
    if (!part) return socket.emit('toast', { type: 'error', text: 'Phụ kiện không tồn tại.' });
    const eco = ensureUserEconomy(user);
    if (eco.ownedParts.includes(partId)) return socket.emit('toast', { type: 'info', text: 'Bạn đã sở hữu món này.' });
    if (part.price > 0) {
      if (part.priceType === 'gems') {
        if ((eco.gems || 0) < part.price) return socket.emit('toast', { type: 'error', text: `Không đủ Kim cương (cần ${part.price}).` });
        eco.gems -= part.price;
      } else {
        if ((eco.candy || 0) < part.price) return socket.emit('toast', { type: 'error', text: `Không đủ Xu/Kẹo (cần ${part.price}).` });
        eco.candy -= part.price;
      }
    }
    eco.ownedParts.push(partId);
    persistStore();
    socket.emit('profile:state', buildProfile(user));
    socket.emit('toast', { type: 'success', text: `Đã mở khóa "${part.name}"!` });
  });

  socket.on('avatar:update', (rawAvatar) => {
    const user = requireAuth();
    if (!user) return;
    const requestedAvatar = sanitizeAvatar(rawAvatar);
    const eco = ensureUserEconomy(user);
    const isV52Skin = /^sk_(v37|top)_[a-z0-9_]+$/i.test(String(requestedAvatar.skinId || ''));
    if (requestedAvatar.mode === 'skin' && !isV52Skin && !eco.owned.includes(requestedAvatar.skinId)) {
      return socket.emit('toast', { type: 'error', text: 'Bạn chưa sở hữu skin này.' });
    }
    const checkSlots = ['eyes', 'mouth', 'hair', 'top', 'bottom', 'outfit', 'acc', 'hat', 'wing', 'boots'];
    for (const slot of checkSlots) {
      const pid = requestedAvatar[slot];
      if (pid && pid !== 'none' && !eco.ownedParts.includes(pid)) {
        requestedAvatar[slot] = 'none';
      }
    }
    user.avatar = requestedAvatar;
    persistStore();
    socket.emit('avatar:updated', user.avatar);
    const code = userRoom.get(user.id);
    const room = code && rooms.get(code);
    if (room) {
      if (room.game) emitGameStateForAll(room);
      else emitRoomState(room);
    }
  });

  // === ADMIN PANEL SOCKET API (STRICT SERVER-SIDE AUTHORIZATION) ===
  function buildAdminOverview() {
    const users = Object.values(store.users).map((u) => {
      const eco = ensureUserEconomy(u);
      return {
        id: u.id,
        username: u.username,
        tag: u.tag,
        role: isAdminUser(u) ? 'admin' : 'user',
        banned: !!u.banned,
        online: userSockets.has(u.id),
        candy: eco.candy || 0,
        gems: eco.gems || 0,
        ownedCount: (eco.ownedParts || []).length,
        wins: u.stats?.wins || 0,
        games: u.stats?.games || 0,
      };
    }).sort((a, b) => (b.role === 'admin') - (a.role === 'admin') || (b.online - a.online) || a.username.localeCompare(b.username));
    const roomList = [...rooms.values()].map((r) => ({
      code: r.code,
      name: r.name,
      players: r.players.length,
      maxPlayers: r.maxPlayers,
      inGame: !!r.game,
    }));
    return { users, rooms: roomList, totalParts: PARTS_CATALOG.length, totalSkins: VALID_SKINS.length };
  }

  socket.on('admin:overview', () => {
    const user = requireAuth();
    if (!requireAdmin(user)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    socket.emit('admin:overview:data', buildAdminOverview());
  });

  socket.on('admin:unlockAll', ({ targetUserId } = {}) => {
    const user = requireAuth();
    if (!requireAdmin(user)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const target = targetUserId && store.users[targetUserId] ? store.users[targetUserId] : user;
    unlockAllForUser(target);
    persistStoreNow();
    if (target.id === user.id) socket.emit('profile:state', buildProfile(target));
    else {
      const sids = userSockets.get(target.id);
      if (sids) sids.forEach((sid) => io.to(sid).emit('profile:state', buildProfile(target)));
    }
    socket.emit('admin:overview:data', buildAdminOverview());
    socket.emit('toast', { type: 'success', text: `Đã mở khóa TẤT CẢ vật phẩm cho ${target.username}!` });
  });

  socket.on('admin:grantCurrency', ({ targetUserId, candy, gems } = {}) => {
    const user = requireAuth();
    if (!requireAdmin(user)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const target = targetUserId && store.users[targetUserId] ? store.users[targetUserId] : user;
    const eco = ensureUserEconomy(target);
    const dc = Math.trunc(Number(candy) || 0);
    const dg = Math.trunc(Number(gems) || 0);
    eco.candy = Math.max(0, (eco.candy || 0) + dc);
    eco.gems = Math.max(0, (eco.gems || 0) + dg);
    persistStoreNow();
    if (target.id === user.id) socket.emit('profile:state', buildProfile(target));
    else {
      const sids = userSockets.get(target.id);
      if (sids) sids.forEach((sid) => io.to(sid).emit('profile:state', buildProfile(target)));
    }
    socket.emit('admin:overview:data', buildAdminOverview());
    socket.emit('toast', { type: 'success', text: `Đã cập nhật tiền cho ${target.username} (${dc>=0?'+':''}${dc} Xu, ${dg>=0?'+':''}${dg} 💎)` });
  });

  socket.on('admin:toggleBan', ({ targetUserId } = {}) => {
    const user = requireAuth();
    if (!requireAdmin(user)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const target = targetUserId && store.users[targetUserId];
    if (!target) return socket.emit('toast', { type: 'error', text: 'Không tìm thấy tài khoản.' });
    if (isAdminUser(target)) return socket.emit('toast', { type: 'error', text: 'Không thể khóa tài khoản Admin.' });
    target.banned = !target.banned;
    if (target.banned) {
      for (const [tok, uid] of Object.entries(store.sessions)) {
        if (uid === target.id) delete store.sessions[tok];
      }
      const sids = userSockets.get(target.id);
      if (sids) sids.forEach((sid) => {
        io.to(sid).emit('auth:expired', 'Tài khoản của bạn đã bị khóa bởi Admin.');
      });
    }
    persistStoreNow();
    socket.emit('admin:overview:data', buildAdminOverview());
    socket.emit('toast', { type: 'success', text: target.banned ? `Đã khóa ${target.username}.` : `Đã mở khóa ${target.username}.` });
  });

  socket.on('admin:resetPassword', ({ targetUserId, newPassword } = {}) => {
    const user = requireAuth();
    if (!requireAdmin(user)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const target = targetUserId && store.users[targetUserId];
    const cleanP = String(newPassword || '').trim();
    if (!target) return socket.emit('toast', { type: 'error', text: 'Không tìm thấy tài khoản.' });
    if (cleanP.length < 6) return socket.emit('toast', { type: 'error', text: 'Mật khẩu mới cần tối thiểu 6 ký tự.' });
    const { salt, hash } = hashPassword(cleanP);
    target.salt = salt;
    target.passwordHash = hash;
    persistStoreNow();
    socket.emit('toast', { type: 'success', text: `Đã đặt lại mật khẩu cho ${target.username}.` });
  });

  socket.on('admin:deleteUser', ({ targetUserId } = {}) => {
    const user = requireAuth();
    if (!requireAdmin(user)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const target = targetUserId && store.users[targetUserId];
    if (!target) return;
    if (isAdminUser(target)) return socket.emit('toast', { type: 'error', text: 'Không thể xóa tài khoản Admin.' });
    delete store.users[target.id];
    for (const [tok, uid] of Object.entries(store.sessions)) {
      if (uid === target.id) delete store.sessions[tok];
    }
    persistStoreNow();
    socket.emit('admin:overview:data', buildAdminOverview());
    socket.emit('toast', { type: 'success', text: `Đã xóa tài khoản ${target.username}.` });
  });

  socket.on('admin:broadcast', ({ message } = {}) => {
    const user = requireAuth();
    if (!requireAdmin(user)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const txt = sanitizeText(message, 200).trim();
    if (!txt) return;
    io.emit('toast', { type: 'info', text: `👑 [ADMIN]: ${txt}` });
    socket.emit('toast', { type: 'success', text: 'Đã gửi thông báo toàn server!' });
  });

  socket.on('admin:closeRoom', ({ code } = {}) => {
    const user = requireAuth();
    if (!requireAdmin(user)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const room = code && rooms.get(code);
    if (!room) return;
    room.players.forEach((p) => {
      userRoom.delete(p.id);
      const sids = userSockets.get(p.id);
      if (sids) sids.forEach((sid) => {
        io.to(sid).emit('room:closed');
        io.to(sid).emit('toast', { type: 'info', text: 'Phòng đã được Admin đóng.' });
      });
    });
    rooms.delete(code);
    emitRoomsList();
    socket.emit('admin:overview:data', buildAdminOverview());
    socket.emit('toast', { type: 'success', text: `Đã đóng phòng ${code}.` });
  });

  // === SOCIAL CHAT HUB (GLOBAL & REGIONAL) ===
  socket.on('chat:hub:history', ({ region } = {}) => {
    const user = requireAuth();
    if (!user) return;
    socket.emit('chat:hub:global:list', globalChatHistory);
    const reg = VALID_REGIONS.includes(region) ? region : 'hcm';
    socket.emit('chat:hub:region:list', { region: reg, messages: regionChatHistory[reg] || [] });
  });

  socket.on('chat:region:join', ({ region } = {}) => {
    const user = requireAuth();
    if (!user) return;
    const reg = VALID_REGIONS.includes(region) ? region : 'hcm';
    VALID_REGIONS.forEach((r) => socket.leave('region:' + r));
    socket.join('region:' + reg);
    socket.data.chatRegion = reg;
    socket.emit('chat:hub:region:list', { region: reg, messages: regionChatHistory[reg] || [] });
  });

  socket.on('chat:global:send', ({ text, sticker } = {}) => {
    const user = requireAuth();
    if (!user) return;
    const _cd = checkChatCooldown('global:' + user.id, typeof text === 'string' ? text.trim() : '', 2000, 8000);
    if (!_cd.ok) return socket.emit('toast', { type: 'warn', text: _cd.reason === 'dup' ? 'Đừng gửi lặp lại tin nhắn giống hệt nhau!' : `⏳ Gửi chậm lại! Đợi ${_cd.waitSec}s nữa nhé.` });
    const stk = typeof sticker === 'string' && VALID_STICKER_IDS.has(sticker) ? sticker : '';
    const clean = filterBadWordsV47(sanitizeText(text, 220).trim());
    if (!clean && !stk) return;
    const cObj = ensureCosmetics(user);
    const msg = {
      id: crypto.randomUUID(),
      username: user.username,
      tag: user.tag,
      isVip: (cObj.vipUntil || 0) > Date.now() || isAdminUser(user),
      cosmetics: cObj,
      topBadge: getUserTopBadge(user.username),
      sticker: stk,
      text: clean,
      time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      channel: 'global',
    };
    globalChatHistory.push(msg);
    if (globalChatHistory.length > 50) globalChatHistory.shift();
    io.emit('chat:global:msg', msg);
  });

  socket.on('chat:region:send', ({ region, text, sticker } = {}) => {
    const user = requireAuth();
    if (!user) return;
    const _cd = checkChatCooldown('region:' + user.id, typeof text === 'string' ? text.trim() : '', 2000, 8000);
    if (!_cd.ok) return socket.emit('toast', { type: 'warn', text: _cd.reason === 'dup' ? 'Đừng gửi lặp lại tin nhắn giống hệt nhau!' : `⏳ Gửi chậm lại! Đợi ${_cd.waitSec}s nữa nhé.` });
    const reg = VALID_REGIONS.includes(region) ? region : (socket.data.chatRegion || 'hcm');
    const stk = typeof sticker === 'string' && VALID_STICKER_IDS.has(sticker) ? sticker : '';
    const clean = filterBadWordsV47(sanitizeText(text, 220).trim());
    if (!clean && !stk) return;
    const cObj = ensureCosmetics(user);
    const msg = {
      id: crypto.randomUUID(),
      username: user.username,
      tag: user.tag,
      isVip: (cObj.vipUntil || 0) > Date.now() || isAdminUser(user),
      cosmetics: cObj,
      topBadge: getUserTopBadge(user.username),
      sticker: stk,
      text: clean,
      region: reg,
      time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      channel: 'region',
    };
    regionChatHistory[reg] ||= [];
    regionChatHistory[reg].push(msg);
    if (regionChatHistory[reg].length > 50) regionChatHistory[reg].shift();
    io.to('region:' + reg).emit('chat:region:msg', msg);
  });

  socket.on('friends:request', ({ query }) => {
    const user = requireAuth();
    if (!user) return;
    const target = getUserByNumericId(query) || getUserByTag(query) || getUserByName(query);
    if (!target) return socket.emit('toast', { type: 'error', text: 'Không tìm thấy người chơi.' });
    if (target.id === user.id) return socket.emit('toast', { type: 'error', text: 'Không thể tự kết bạn với chính mình.' });
    if (user.friends.includes(target.id)) return socket.emit('toast', { type: 'info', text: 'Hai bạn đã là bạn bè.' });
    if (user.outgoingRequests.includes(target.id)) return socket.emit('toast', { type: 'info', text: 'Đã gửi lời mời trước đó.' });

    if (user.incomingRequests.includes(target.id)) {
      user.incomingRequests = user.incomingRequests.filter((id) => id !== target.id);
      target.outgoingRequests = target.outgoingRequests.filter((id) => id !== user.id);
      user.friends.push(target.id);
      target.friends.push(user.id);
      persistStore();
      emitToUser(user.id, 'friends:updated', buildFriendsPayload(user.id));
      emitToUser(target.id, 'friends:updated', buildFriendsPayload(target.id));
      return socket.emit('toast', { type: 'success', text: `Đã trở thành bạn bè với ${target.tag}!` });
    }

    user.outgoingRequests.push(target.id);
    target.incomingRequests.push(user.id);
    persistStore();
    emitToUser(user.id, 'friends:updated', buildFriendsPayload(user.id));
    emitToUser(target.id, 'friends:updated', buildFriendsPayload(target.id));
    emitToUser(target.id, 'toast', { type: 'info', text: `${user.tag} đã gửi lời mời kết bạn.` });
    socket.emit('toast', { type: 'success', text: `Đã gửi lời mời tới ${target.tag}.` });
  });

  socket.on('friends:respond', ({ targetId, accept }) => {
    const user = requireAuth();
    if (!user) return;
    const target = getUserById(targetId);
    user.incomingRequests = user.incomingRequests.filter((id) => id !== targetId);
    if (target) {
      target.outgoingRequests = target.outgoingRequests.filter((id) => id !== user.id);
      if (accept && !user.friends.includes(target.id)) {
        user.friends.push(target.id);
        target.friends.push(user.id);
        emitToUser(target.id, 'toast', { type: 'success', text: `${user.tag} đã chấp nhận kết bạn!` });
      }
      emitToUser(target.id, 'friends:updated', buildFriendsPayload(target.id));
    }
    persistStore();
    emitToUser(user.id, 'friends:updated', buildFriendsPayload(user.id));
  });

  socket.on('friends:remove', ({ targetId }) => {
    const user = requireAuth();
    if (!user) return;
    const target = getUserById(targetId);
    user.friends = user.friends.filter((id) => id !== targetId);
    if (target) {
      target.friends = target.friends.filter((id) => id !== user.id);
      emitToUser(target.id, 'friends:updated', buildFriendsPayload(target.id));
    }
    persistStore();
    emitToUser(user.id, 'friends:updated', buildFriendsPayload(user.id));
  });

  socket.on('friends:invite', ({ targetId }) => {
    const user = requireAuth();
    if (!user) return;
    const code = userRoom.get(user.id);
    const room = code && rooms.get(code);
    if (!room) return socket.emit('toast', { type: 'error', text: 'Bạn chưa ở trong phòng nào.' });
    if (!user.friends.includes(targetId)) return;
    emitToUser(targetId, 'room:invite', {
      roomCode: room.code,
      roomName: room.name,
      fromTag: user.tag
    });
    socket.emit('toast', { type: 'success', text: 'Đã gửi lời mời vào phòng!' });
  });

  socket.on('room:create', ({ name, maxPlayers, isPrivate }) => {
    const user = requireAuth();
    if (!user) return;
    removePlayerFromRoom(user.id, socket);
    const room = createRoom({ hostUser: user, name, maxPlayers, isPrivate });
    userRoom.set(user.id, room.code);
    socket.join(`room:${room.code}`);
    emitRoomState(room);
    addSystemChat(room, `🏠 ${user.username} đã tạo phòng "${room.name}" — Mã phòng: ${room.code}. Chia sẻ mã này để mọi người tham gia!`);
    notifyFriendsPresence(user.id);
  });

  socket.on('room:join', ({ code }) => {
    const user = requireAuth();
    if (!user) return;
    const normalized = String(code || '').trim().toUpperCase();
    const room = rooms.get(normalized);
    if (!room) return socket.emit('toast', { type: 'error', text: 'Không tìm thấy mã phòng.' });
    if (room.game) return socket.emit('toast', { type: 'error', text: 'Phòng này đang trong trận.' });
    if (room.players.length >= room.maxPlayers) return socket.emit('toast', { type: 'error', text: 'Phòng đã đầy.' });

    removePlayerFromRoom(user.id, socket);
    room.players.push({
      seat: room.players.length + 1,
      id: user.id,
      username: user.username,
      tag: user.tag
    });
    userRoom.set(user.id, room.code);
    socket.join(`room:${room.code}`);
    emitRoomState(room);
    addSystemChat(room, `👋 ${user.username} đã tham gia phòng (${room.players.length}/${room.maxPlayers}).`);
    io.to(`room:${room.code}`).emit('toast', { type: 'info', text: `${user.username} đã tham gia phòng!` });
    if (room.players.length === 8) {
      addSystemChat(room, `✅ Đã đủ 8 người chơi! Chủ phòng có thể nhấn "Bắt đầu" để vào trận.`);
      io.to(`room:${room.code}`).emit('toast', { type: 'success', text: 'Đã đủ người! Chủ phòng có thể bắt đầu.' });
    }
    notifyFriendsPresence(user.id);
  });

  socket.on('room:leave', () => {
    const user = requireAuth();
    if (!user) return;
    removePlayerFromRoom(user.id, socket);
    socket.emit('room:left');
    socket.emit('rooms:list', publicRoomList());
  });

  socket.on('room:kick', ({ targetId }) => {
    const user = requireAuth();
    if (!user) return;
    const code = userRoom.get(user.id);
    const room = code && rooms.get(code);
    if (!room || room.hostId !== user.id || room.game) return;
    if (targetId === user.id) return;
    const kickedPlayer = room.players.find((p) => p.id === targetId);
    room.players = room.players.filter((p) => p.id !== targetId);
    room.players.forEach((p, idx) => { p.seat = idx + 1; });
    userRoom.delete(targetId);
    emitToUser(targetId, 'room:left');
    emitToUser(targetId, 'toast', { type: 'error', text: 'Bạn đã bị chủ phòng mời ra.' });
    if (kickedPlayer) addSystemChat(room, `🚫 ${kickedPlayer.username} đã bị chủ phòng mời ra khỏi phòng.`);
    emitRoomState(room);
    notifyFriendsPresence(targetId);
  });

  socket.on('game:start', () => {
    const user = requireAuth();
    if (!user) return;
    const code = userRoom.get(user.id);
    const room = code && rooms.get(code);
    if (!room || room.hostId !== user.id || room.game) return;
    if (room.players.length < 8) {
      return socket.emit('toast', { type: 'error', text: 'Cần tối thiểu 8 người chơi thật để bắt đầu.' });
    }
    startGame(room);
  });

  socket.on('game:action', (payload) => {
    const user = requireAuth();
    if (!user) return;
    const code = userRoom.get(user.id);
    const room = code && rooms.get(code);
    if (!room || !room.game) return;
    const g = room.game;
    const me = g.players.find((p) => p.id === user.id && p.alive);
    if (!me) return;

    if (g.phase === 'night') {
      const target = Number(payload?.target) || null;
      const target2 = Number(payload?.target2) || null;
      const targetPlayer = target && g.players.find((p) => p.seat === target && p.alive);
      const targetPlayer2 = target2 && g.players.find((p) => p.seat === target2 && p.alive);
      const canTarget = ['seer', 'aura_seer', 'bodyguard', 'doctor', 'witch', 'wolf_seer', 'werewolf', 'alpha_wolf', 'serial_killer'].includes(me.role);
      if (canTarget && !targetPlayer) return socket.emit('toast', { type: 'error', text: 'Mục tiêu không hợp lệ.' });
      if (me.role === 'detective' && (!targetPlayer || !targetPlayer2 || target === target2)) return socket.emit('toast', { type: 'error', text: 'Thám Tử cần chọn hai người còn sống khác nhau.' });
      if (me.role === 'medium' && (!target || !g.players.some((p) => p.seat === target && !p.alive && ROLE_META[p.role]?.team === 'village'))) return socket.emit('toast', { type: 'error', text: 'Hãy chọn một dân làng đã chết.' });
      if (!canTarget && !['detective', 'medium'].includes(me.role)) return;
      const witchMode = payload?.witchMode === 'heal' ? 'heal' : 'poison';
      if (me.role === 'witch' && witchMode === 'heal' && !me.witchHeal) return socket.emit('toast', { type: 'error', text: 'Bạn đã dùng bình cứu.' });
      if (me.role === 'witch' && witchMode === 'poison' && !me.witchPoison) return socket.emit('toast', { type: 'error', text: 'Bạn đã dùng bình độc.' });
      g.nightActions[me.id] = { target, target2, witchMode };
      emitToUser(me.id, 'game:state', buildGameStateForPlayer(room, me.id));
    } else if (g.phase === 'voting') {
      const target = Number(payload?.target) || null;
      const targetPlayer = target && g.players.find((p) => p.seat === target && p.alive);
      if (!targetPlayer || targetPlayer.id === me.id) return socket.emit('toast', { type: 'error', text: 'Bạn phải chọn một người chơi còn sống khác.' });
      g.votes[me.id] = target;
      emitGameStateForAll(room);
    }
  });

  socket.on('game:special', ({ kind, target }) => {
    const user = requireAuth();
    if (!user) return;
    const code = userRoom.get(user.id);
    const room = code && rooms.get(code);
    if (!room || !room.game) return;
    const g = room.game;
    const me = g.players.find((p) => p.id === user.id && p.alive);
    if (!me) return;

    if (kind === 'mayor_reveal' && me.role === 'mayor' && !me.mayorUsed && (g.phase === 'discussion' || g.phase === 'voting')) {
      me.revealed = true;
      me.mayorUsed = true;
      addSystemChat(room, `Thị Trưởng #${me.seat} ${me.username} đã lật bài! Phiếu vote x2.`);
      emitGameStateForAll(room);
    } else if (kind === 'shadow_hide' && me.role === 'shadow_wolf' && !me.shadowUsed && g.phase === 'voting') {
      me.shadowUsed = true;
      g.shadowActive = true;
      addSystemChat(room, 'Sói Bóng Tối đã che khuất toàn bộ số phiếu ngày hôm nay!');
      emitGameStateForAll(room);
    } else if (kind === 'gunner_shoot' && me.role === 'gunner' && me.bullets > 0 && (g.phase === 'discussion' || g.phase === 'voting')) {
      const t = g.players.find((p) => p.seat === Number(target) && p.alive);
      if (!t || t.id === me.id) return;
      me.bullets -= 1;
      me.revealed = true;
      t.alive = false;
      addSystemChat(room, `Thợ Săn #${me.seat} đã bắn hạ #${t.seat} ${t.username} (${ROLE_META[t.role].name})!`);
      if (checkWinner(room)) {
        g.phase = 'end';
        clearRoomTimer(room);
        addSystemChat(room, g.winText);
        applyGameRewards(room);
      }
      emitGameStateForAll(room);
    }
  });

  
  // v45: Explicit Skip Vote action
  socket.on('game:skip_vote', () => {
    const user = requireAuth();
    if (!user) return;
    const code = userRoom.get(user.id);
    const room = code && rooms.get(code);
    if (!room || !room.game) return;
    const g = room.game;
    const me = g.players.find((p) => p.id === user.id && p.alive);
    if (!me || g.phase !== 'voting') return;
    g.votes[user.id] = 0;
    emitToUser(user.id, 'game:notice', 'Bạn đã chọn Bỏ phiếu trống lượt này.');
    emitGameStateForAll(room);
  });

  socket.on('game:chat', ({ channel, text }) => {
    const user = requireAuth();
    if (!user) return;
    const code = userRoom.get(user.id);
    const room = code && rooms.get(code);
    if (!room) return;
    const clean = filterBadWordsV47(sanitizeText(text, 220));
    if (!clean) return;

    const _cd = checkChatCooldown('game:' + user.id, clean, 2000, 5000);
    if (!_cd.ok) return emitToUser(user.id, 'game:notice', `⏳ Chat chậm lại (${_cd.waitSec}s) để tránh spam!`);
    if (!room.game) {
      io.to(`room:${room.code}`).emit('game:chat', {
        id: randomCode(8),
        channel: 'public',
        sender: user.username,
        senderSeat: room.players.find((p) => p.id === user.id)?.seat || 0,
        text: clean,
        ts: Date.now()
      });
      return;
    }

    const g = room.game;
    const me = g.players.find((p) => p.id === user.id);
    if (!me) return;

    const ch = channel === 'wolf' ? 'wolf' : channel === 'dead' ? 'dead' : 'public';
    if (ch === 'wolf' && (ROLE_META[me.role]?.team !== 'wolf' || !me.alive || g.phase !== 'night')) return;
    if (ch === 'dead' && me.alive) return;
    if (ch === 'public' && (!me.alive || g.phase === 'night')) return;

    const msg = {
      id: randomCode(8),
      channel: ch,
      sender: me.username,
      senderSeat: me.seat,
      text: clean,
      ts: Date.now()
    };
    g.chat.push(msg);

    if (ch === 'wolf') {
      for (const p of g.players) {
        if (ROLE_META[p.role]?.team === 'wolf') emitToUser(p.id, 'game:chat', msg);
      }
    } else if (ch === 'dead') {
      for (const p of g.players) {
        if (!p.alive) emitToUser(p.id, 'game:chat', msg);
      }
    } else {
      io.to(`room:${room.code}`).emit('game:chat', msg);
    }
  });

  
  // v40: Voice mic speaking state & WebRTC signaling relay inside room
  
  // v43: In-game fun emote throw / flower gift relay inside room
  
  // v47: Voice Note (Audio message bubble in Global or Room chat, max 15s / ~260KB base64, 5s cooldown)
  
  // v49: Diamond top-up request queue (notifies online Admins immediately)
  socket.on('topup:request', (payload) => {
    const user = requireAuth();
    if (!user || !payload) return;
    const _cd = checkChatCooldown('topup:' + user.id, '', 10000, 0);
    if (!_cd.ok) return socket.emit('toast', { type: 'warn', text: `⏳ Đợi ${_cd.waitSec}s trước khi gửi lại yêu cầu nạp.` });
    const reqObj = {
      id: randomCode(8),
      userId: user.id,
      username: user.username,
      vnd: Math.max(0, Number(payload.vnd) || 0),
      gems: Math.max(0, Number(payload.gems) || 0),
      memo: sanitizeText(payload.memo, 60),
      ts: Date.now()
    };
    if (!Array.isArray(store.topupRequests)) store.topupRequests = [];
    const userPending = store.topupRequests.filter((x) => x.userId === user.id && x.status === 'pending').length;
    if (userPending >= 2) {
      return socket.emit('toast', { type: 'warn', text: 'Bạn đang có 2 đơn nạp chờ duyệt. Vui lòng đợi Admin kiểm tra xong rồi mới tạo thêm nhé!' });
    }
    const _ecoNow = ensureUserEconomy(user);
    reqObj.numericId = ensureNumericId(user);
    reqObj.handle = user.handle || ('@' + String(user.username || 'user').toLowerCase().replace(/[^a-z0-9]/g, ''));
    reqObj.email = user.email || '';
    reqObj.currentGems = Number(_ecoNow.gems || 0);
    reqObj.transferCode = 'MSO-' + String(reqObj.id || randomCode(6)).toUpperCase().slice(0, 6);
    reqObj.status = 'pending';
    store.topupRequests.unshift(reqObj);
    if (store.topupRequests.length > 200) store.topupRequests.length = 200;
    persistStore();
    console.log('[TOPUP REQUEST]', reqObj);
    // Notify all Admin accounts via Inbox + live toast
    for (const u of Object.values(store.users)) {
      if (u && isAdminUser(u)) {
        pushInbox(u, {
          title: '💳 Đơn nạp Kim Cương mới',
          body: `${reqObj.username} (ID ${reqObj.numericId}) yêu cầu ${reqObj.vnd.toLocaleString('vi-VN')}đ → +${reqObj.gems} 💎 [${reqObj.memo || 'Không ghi chú'}]`,
          type: 'topup_admin'
        });
      }
    }
    for (const [uid, sids] of userSockets.entries()) {
      const u = store.users[uid];
      if (u && isAdminUser(u)) {
        for (const sid of sids) {
          io.to(sid).emit('toast', { type: 'info', text: `💎 Đơn nạp mới: ${reqObj.username} — ${reqObj.vnd.toLocaleString('vi-VN')}đ (${reqObj.gems} 💎)` });
        }
      }
    }
    socket.emit('toast', { type: 'success', text: 'Đã ghi nhận yêu cầu nạp! Admin sẽ kiểm tra & cộng Kim Cương ngay.' });
  });

  socket.on('voice_note', (payload) => {
    const user = requireAuth();
    if (!user || !payload || typeof payload.audioData !== 'string') return;
    const _cd = checkChatCooldown('voice:' + user.id, '', 5000, 0);
    if (!_cd.ok) return socket.emit('toast', { type: 'warn', text: `⏳ Đợi ${_cd.waitSec}s rồi gửi tin nhắn thoại tiếp nhé.` });
    if (!payload.audioData.startsWith('data:audio/') || payload.audioData.length > 350000) {
      return socket.emit('toast', { type: 'error', text: 'Tin nhắn thoại quá dài (tối đa 15 giây).' });
    }
    const dur = Math.min(15, Math.max(1, Math.round(Number(payload.duration) || 1)));
    const msg = {
      id: randomCode(8),
      username: user.username,
      avatar: sanitizeAvatar(user.avatar),
      cosmetics: ensureCosmetics(user),
      topBadge: getUserTopBadge(user.username),
      audioData: payload.audioData,
      duration: dur,
      scope: payload.scope === 'room' ? 'room' : 'global',
      time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    };
    if (msg.scope === 'room') {
      const code = userRoom.get(user.id);
      if (code) io.to(`room:${code}`).emit('voice_note', msg);
    } else {
      io.emit('voice_note', msg);
    }
  });

  socket.on('fun_emote', (payload) => {
    const code = payload && payload.roomCode ? String(payload.roomCode).toUpperCase() : '';
    const room = rooms.get(code);
    if (!room) return;
    const pl = room.players.find((p) => p.socketId === socket.id);
    if (!pl) return;
    const _cdEm = checkChatCooldown('emote:' + socket.id, '', 2000, 0);
    if (!_cdEm.ok) return;
    const em = String(payload.emoji || '').slice(0, 8);
    if (!em) return;
    socket.to(code).emit('fun_emote', { from: pl.username, emoji: em, name: String(payload.name || '').slice(0, 24) });
  });

  socket.on('voice_speaking', (payload) => {
    const code = payload && payload.roomCode ? String(payload.roomCode).toUpperCase() : '';
    const room = rooms.get(code);
    if (!room) return;
    const pl = room.players.find((p) => p.socketId === socket.id);
    if (!pl) return;
    socket.to(code).emit('voice_speaking', { username: pl.username, seat: pl.seat, speaking: !!payload.speaking });
  });
  socket.on('voice_signal', (payload) => {
    const targetId = payload && payload.targetSocketId;
    if (!targetId) return;
    io.to(targetId).emit('voice_signal', { fromSocketId: socket.id, signal: payload.signal });
  });

  socket.on('disconnect', () => {
    if (!authedUserId) return;
    const set = userSockets.get(authedUserId);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) {
        userSockets.delete(authedUserId);
        const code = userRoom.get(authedUserId);
        const room = code && rooms.get(code);
        if (room && room.game) {
          const gp = room.game.players.find((p) => p.id === authedUserId);
          if (gp) gp.connected = false;
          emitGameStateForAll(room);
        }
        notifyFriendsPresence(authedUserId);
      }
    }
  });
  // === v59: RANDOM ROOM QUICK-MATCH ===
  socket.on('room:join_random', () => {
    const user = requireAuth();
    if (!user) return;
    // Find fullest open public waiting room
    const candidates = [...rooms.values()]
      .filter((r) => !r.isPrivate && !r.game && r.players.length < r.maxPlayers)
      .sort((a, b) => b.players.length - a.players.length);
    if (candidates.length > 0) {
      const room = candidates[0];
      removePlayerFromRoom(user.id, socket);
      if (!room.players.some((p) => p.id === user.id)) {
        room.players.push({ id: user.id, username: user.username, tag: user.tag, numericId: ensureNumericId(user), avatar: sanitizeAvatar(user.avatar), ready: true });
      }
      userRoom.set(user.id, room.code);
      socket.join(`room:${room.code}`);
      emitRoomState(room);
      addSystemChat(room, `🎲 ${user.username} đã vào phòng ngẫu nhiên!`);
      notifyFriendsPresence(user.id);
      return socket.emit('toast', { type: 'success', text: `🎲 Đã ghép vào phòng "${room.name}" (${room.code})!` });
    }
    // No open room -> create a public 12-player room automatically
    removePlayerFromRoom(user.id, socket);
    const room = createRoom({ hostUser: user, name: `Phòng Ngẫu Nhiên #${randomCode(3)}`, maxPlayers: 12, isPrivate: false });
    userRoom.set(user.id, room.code);
    socket.join(`room:${room.code}`);
    emitRoomState(room);
    addSystemChat(room, `🎲 ${user.username} đã mở phòng ngẫu nhiên (${room.code}) — mọi người vào chung nhé!`);
    notifyFriendsPresence(user.id);
    socket.emit('toast', { type: 'success', text: `Chưa có phòng trống nên đã tạo phòng mới (${room.code})!` });
  });

  // === v59: IN-GAME INBOX ===
  socket.on('inbox:get', () => {
    const user = requireAuth();
    if (!user) return;
    const list = ensureInbox(user);
    socket.emit('inbox:data', { items: list, unread: list.filter((x) => !x.read).length });
  });

  socket.on('inbox:read_all', () => {
    const user = requireAuth();
    if (!user) return;
    ensureInbox(user).forEach((x) => { x.read = true; });
    persistStore();
    socket.emit('inbox:data', { items: ensureInbox(user), unread: 0 });
  });

  socket.on('inbox:delete', ({ id } = {}) => {
    const user = requireAuth();
    if (!user) return;
    user.inbox = ensureInbox(user).filter((x) => x.id !== id);
    persistStore();
    socket.emit('inbox:data', { items: user.inbox, unread: user.inbox.filter((x) => !x.read).length });
  });

  // === v59: ADMIN TOP-UP QUEUE (LIST / APPROVE / REJECT) ===
  socket.on('admin:topup:list', () => {
    const user = requireAuth();
    if (!user || !isAdminUser(user)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const list = (Array.isArray(store.topupRequests) ? store.topupRequests : []).map((r) => {
      const u = store.users[r.userId];
      return Object.assign({}, r, {
        handle: r.handle || (u && u.handle) || '',
        numericId: r.numericId || (u ? ensureNumericId(u) : '---'),
        email: r.email || (u && u.email) || '',
        currentGems: u ? Number(ensureUserEconomy(u).gems || 0) : Number(r.currentGems || 0),
        tag: u ? u.tag : ''
      });
    });
    socket.emit('admin:topup:data', { requests: list });
  });

  socket.on('admin:topup:approve', ({ requestId } = {}) => {
    const admin = requireAuth();
    if (!admin || !isAdminUser(admin)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const list = Array.isArray(store.topupRequests) ? store.topupRequests : [];
    const reqObj = list.find((x) => x.id === requestId);
    if (!reqObj) return socket.emit('toast', { type: 'error', text: 'Không tìm thấy đơn nạp.' });
    if (reqObj.status !== 'pending') return socket.emit('toast', { type: 'warn', text: 'Đơn này đã xử lý trước đó rồi.' });
    const target = store.users[reqObj.userId];
    if (!target) return socket.emit('toast', { type: 'error', text: 'Không tìm thấy người chơi của đơn này.' });
    const eco = ensureUserEconomy(target);
    eco.gems = Number(eco.gems || 0) + Number(reqObj.gems || 0);
    reqObj.status = 'approved';
    reqObj.handledBy = admin.username;
    reqObj.handledAt = Date.now();
    pushInbox(target, {
      title: '💎 Nạp Kim Cương thành công!',
      body: `Admin đã duyệt đơn ${reqObj.vnd.toLocaleString('vi-VN')}đ và cộng +${reqObj.gems} 💎 vào tài khoản của bạn.`,
      type: 'topup_ok'
    });
    const tsids = userSockets.get(target.id);
    if (tsids) {
      for (const sid of tsids) {
        io.to(sid).emit('profile:state', buildProfile(target));
        io.to(sid).emit('toast', { type: 'success', text: `💎 Bạn vừa nhận +${reqObj.gems} Kim Cương từ đơn nạp!` });
      }
    }
    persistStore();
    socket.emit('admin:topup:data', { requests: list });
    socket.emit('toast', { type: 'success', text: `✅ Đã duyệt +${reqObj.gems} 💎 cho ${target.username}!` });
  });

  // === v61: GIFTCODE REDEEM & ADMIN CREATE ===
  socket.on('giftcode:redeem', ({ code } = {}) => {
    const user = requireAuth();
    if (!user) return;
    const raw = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (raw.length < 3 || raw.length > 24) {
      return socket.emit('toast', { type: 'error', text: 'Mã code không hợp lệ.' });
    }
    const list = ensureGiftcodes();
    const gc = list.find((g) => String(g.code || '').toUpperCase() === raw);
    if (!gc) {
      return socket.emit('toast', { type: 'error', text: `Mã "${raw}" không tồn tại hoặc đã hết hạn!` });
    }
    if (!Array.isArray(user.redeemedCodes)) user.redeemedCodes = [];
    if (user.redeemedCodes.includes(raw)) {
      return socket.emit('toast', { type: 'warn', text: `Bạn đã nhập mã "${raw}" rồi!` });
    }
    if (gc.maxUses > 0 && Number(gc.usedCount || 0) >= Number(gc.maxUses)) {
      return socket.emit('toast', { type: 'error', text: `Mã "${raw}" đã hết lượt sử dụng!` });
    }
    const eco = ensureUserEconomy(user);
    const addCandy = Math.max(0, Number(gc.candy || 0));
    const addGems = Math.max(0, Number(gc.gems || 0));
    eco.candy = Number(eco.candy || 0) + addCandy;
    eco.gems = Number(eco.gems || 0) + addGems;
    user.redeemedCodes.push(raw);
    gc.usedCount = Number(gc.usedCount || 0) + 1;
    pushInbox(user, {
      title: `🎁 Đổi code ${raw} thành công!`,
      body: `Bạn đã nhận +${addCandy.toLocaleString('vi-VN')} 🪙 và +${addGems.toLocaleString('vi-VN')} 💎 (${gc.desc || 'Quà sự kiện'}).`,
      type: 'giftcode'
    });
    persistStore();
    socket.emit('profile:state', buildProfile(user));
    socket.emit('giftcode:ok', { code: raw, candy: addCandy, gems: addGems, redeemedCodes: user.redeemedCodes });
    socket.emit('toast', { type: 'success', text: `🎉 Nhập code ${raw} thành công! +${addCandy} 🪙 • +${addGems} 💎` });
  });

  socket.on('admin:giftcode:list', () => {
    const user = requireAuth();
    if (!user || !isAdminUser(user)) return;
    socket.emit('admin:giftcode:data', { codes: ensureGiftcodes() });
  });

  socket.on('admin:giftcode:create', (payload = {}) => {
    const admin = requireAuth();
    if (!admin || !isAdminUser(admin)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const code = String(payload.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const candy = Math.max(0, Math.min(1000000, Math.floor(Number(payload.candy) || 0)));
    const gems = Math.max(0, Math.min(100000, Math.floor(Number(payload.gems) || 0)));
    const maxUses = Math.max(0, Math.floor(Number(payload.maxUses) || 0));
    const desc = sanitizeText(payload.desc || 'Code sự kiện Admin tặng', 80);
    if (code.length < 3 || code.length > 20) return socket.emit('toast', { type: 'error', text: 'Mã code phải từ 3–20 ký tự chữ/số.' });
    if (candy === 0 && gems === 0) return socket.emit('toast', { type: 'error', text: 'Phải có ít nhất Kẹo hoặc Kim Cương > 0.' });
    const list = ensureGiftcodes();
    if (list.some((g) => String(g.code || '').toUpperCase() === code)) {
      return socket.emit('toast', { type: 'error', text: `Mã "${code}" đã tồn tại!` });
    }
    list.unshift({ code, candy, gems, maxUses, usedCount: 0, desc });
    persistStore();
    socket.emit('admin:giftcode:data', { codes: list });
    socket.emit('toast', { type: 'success', text: `✅ Đã tạo code "${code}" (+${candy} 🪙, +${gems} 💎)!` });
  });

  socket.on('admin:topup:reject', ({ requestId, reason } = {}) => {
    const admin = requireAuth();
    if (!admin || !isAdminUser(admin)) return socket.emit('toast', { type: 'error', text: 'Bạn không có quyền Admin.' });
    const list = Array.isArray(store.topupRequests) ? store.topupRequests : [];
    const reqObj = list.find((x) => x.id === requestId);
    if (!reqObj) return socket.emit('toast', { type: 'error', text: 'Không tìm thấy đơn nạp.' });
    if (reqObj.status !== 'pending') return socket.emit('toast', { type: 'warn', text: 'Đơn này đã xử lý trước đó rồi.' });
    reqObj.status = 'rejected';
    reqObj.rejectReason = sanitizeText(reason || 'Chưa nhận được chuyển khoản', 120);
    reqObj.handledBy = admin.username;
    reqObj.handledAt = Date.now();
    const target = store.users[reqObj.userId];
    if (target) {
      pushInbox(target, {
        title: '❌ Đơn nạp Kim Cương bị từ chối',
        body: `Đơn ${reqObj.vnd.toLocaleString('vi-VN')}đ (${reqObj.gems} 💎) bị từ chối. Lý do: ${reqObj.rejectReason}. Liên hệ Admin Zalo 0982772648 nếu cần hỗ trợ.`,
        type: 'topup_fail'
      });
    }
    persistStore();
    socket.emit('admin:topup:data', { requests: list });
    socket.emit('toast', { type: 'info', text: `Đã từ chối đơn nạp của ${reqObj.username}.` });
  });
});

(async () => {
  if (SUPABASE_URL && SUPABASE_KEY) {
    await loadStoreFromSupabase();
  }
  server.listen(PORT, () => {
    console.log(`Wolvesville Online server listening on http://localhost:${PORT} (DB: ${SUPABASE_URL ? 'Supabase' : 'local JSON'})`);
  });
})();