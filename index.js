require("dotenv").config();

const fs = require("fs");
const path = require("path");
const ms = require("ms");
const Database = require("better-sqlite3");
const {
Client,
GatewayIntentBits,
Partials,
EmbedBuilder,
ActionRowBuilder,
ButtonBuilder,
ButtonStyle,
StringSelectMenuBuilder,
ChannelSelectMenuBuilder,
RoleSelectMenuBuilder,
UserSelectMenuBuilder,
ModalBuilder,
TextInputBuilder,
TextInputStyle,
PermissionsBitField,
ChannelType,
ActivityType,
MessageFlags,
} = require("discord.js");

// ======================================================
// CORE
// ======================================================
const PREFIX = process.env.PREFIX || "$";
const OWNER_IDS = String(process.env.OWNER_IDS || "")
.split(",")
.map((x) => x.trim())
.filter(Boolean);

const DATA_DIR = path.join(__dirname, "data");
const TRANSCRIPT_DIR = path.join(__dirname, "transcripts");

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(TRANSCRIPT_DIR)) fs.mkdirSync(TRANSCRIPT_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "main.sqlite"));
db.pragma("journal_mode = WAL");

const client = new Client({
intents: [
GatewayIntentBits.Guilds,
GatewayIntentBits.GuildMembers,
GatewayIntentBits.GuildModeration,
GatewayIntentBits.GuildMessages,
GatewayIntentBits.MessageContent,
GatewayIntentBits.DirectMessages,
],
partials: [Partials.Channel],
});

async function fetchCompat(...args) {
if (typeof fetch === "function") return fetch(...args);
const mod = await import("node-fetch");
return mod.default(...args);
}

// ======================================================
// SQLITE SCHEMA / MIGRATION
// ======================================================
function tableExists(tableName) {
const row = db
.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
.get(tableName);
return !!row;
}

function columnExists(tableName, columnName) {
if (!tableExists(tableName)) return false;
const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
return cols.some((c) => c.name === columnName);
}

function ensureColumn(tableName, columnName, definition) {
if (!columnExists(tableName, columnName)) {
db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
}
}

function createBaseSchema() {
db.exec(`
CREATE TABLE IF NOT EXISTS settings (
guild_id TEXT NOT NULL,
key TEXT NOT NULL,
value TEXT NOT NULL DEFAULT '',
PRIMARY KEY (guild_id, key)
);

CREATE TABLE IF NOT EXISTS configs (
guild_id TEXT NOT NULL,
section TEXT NOT NULL,
title TEXT NOT NULL DEFAULT '',
description TEXT NOT NULL DEFAULT '',
image TEXT NOT NULL DEFAULT '',
thumbnail TEXT NOT NULL DEFAULT '',
color TEXT NOT NULL DEFAULT '',
PRIMARY KEY (guild_id, section)
);

CREATE TABLE IF NOT EXISTS config_extra (
guild_id TEXT NOT NULL,
key TEXT NOT NULL,
json TEXT NOT NULL DEFAULT '{}',
PRIMARY KEY (guild_id, key)
);

CREATE TABLE IF NOT EXISTS tickets (
channel_id TEXT PRIMARY KEY,
guild_id TEXT NOT NULL DEFAULT '',
creator_id TEXT NOT NULL DEFAULT '',
added_user_id TEXT NOT NULL DEFAULT '',
mm_id TEXT NOT NULL DEFAULT '',
ticket_type TEXT NOT NULL DEFAULT 'manual',
trade_details TEXT NOT NULL DEFAULT '',
estimated_value TEXT NOT NULL DEFAULT '',
fee_split TEXT NOT NULL DEFAULT 'Not set',
claimed_by TEXT NOT NULL DEFAULT '',
status TEXT NOT NULL DEFAULT 'open',
base_role_id TEXT NOT NULL DEFAULT '',
summary_msg TEXT NOT NULL DEFAULT '',
mercy_declines INTEGER NOT NULL DEFAULT 0,
created_at INTEGER NOT NULL DEFAULT 0,
claimed_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS trades (
channel_id TEXT PRIMARY KEY,
guild_id TEXT NOT NULL DEFAULT '',
trader1_id TEXT NOT NULL DEFAULT '',
trader2_id TEXT NOT NULL DEFAULT '',
trade_type TEXT NOT NULL DEFAULT '',
trade_details TEXT NOT NULL DEFAULT '',
estimated_value TEXT NOT NULL DEFAULT '',
fee_split TEXT NOT NULL DEFAULT 'Not set',
trader1_confirmed INTEGER NOT NULL DEFAULT 0,
trader2_confirmed INTEGER NOT NULL DEFAULT 0,
summary_msg TEXT NOT NULL DEFAULT '',
created_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS saved_roles (
id INTEGER PRIMARY KEY AUTOINCREMENT,
guild_id TEXT NOT NULL,
user_id TEXT NOT NULL,
kind TEXT NOT NULL,
roles TEXT NOT NULL DEFAULT '[]',
until_ts INTEGER NOT NULL DEFAULT 0,
saved_by TEXT NOT NULL DEFAULT '',
created_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS vouches (
guild_id TEXT NOT NULL DEFAULT '',
user_id TEXT NOT NULL,
amount INTEGER NOT NULL DEFAULT 0,
PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS reviews (
id INTEGER PRIMARY KEY AUTOINCREMENT,
guild_id TEXT NOT NULL DEFAULT '',
user_id TEXT NOT NULL,
reviewer_id TEXT NOT NULL,
message TEXT NOT NULL DEFAULT '',
image TEXT NOT NULL DEFAULT '',
created_at INTEGER NOT NULL DEFAULT 0
);
`);

ensureColumn("tickets", "guild_id", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("tickets", "creator_id", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("tickets", "added_user_id", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("tickets", "mm_id", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("tickets", "ticket_type", `TEXT NOT NULL DEFAULT 'manual'`);
ensureColumn("tickets", "trade_details", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("tickets", "estimated_value", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("tickets", "fee_split", `TEXT NOT NULL DEFAULT 'Not set'`);
ensureColumn("tickets", "claimed_by", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("tickets", "status", `TEXT NOT NULL DEFAULT 'open'`);
ensureColumn("tickets", "base_role_id", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("tickets", "summary_msg", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("tickets", "mercy_declines", `INTEGER NOT NULL DEFAULT 0`);
ensureColumn("tickets", "created_at", `INTEGER NOT NULL DEFAULT 0`);
ensureColumn("tickets", "claimed_at", `INTEGER NOT NULL DEFAULT 0`);

ensureColumn("trades", "guild_id", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("trades", "trader1_id", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("trades", "trader2_id", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("trades", "trade_type", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("trades", "trade_details", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("trades", "estimated_value", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("trades", "fee_split", `TEXT NOT NULL DEFAULT 'Not set'`);
ensureColumn("trades", "trader1_confirmed", `INTEGER NOT NULL DEFAULT 0`);
ensureColumn("trades", "trader2_confirmed", `INTEGER NOT NULL DEFAULT 0`);
ensureColumn("trades", "summary_msg", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("trades", "created_at", `INTEGER NOT NULL DEFAULT 0`);

ensureColumn("vouches", "guild_id", `TEXT NOT NULL DEFAULT ''`);
ensureColumn("reviews", "guild_id", `TEXT NOT NULL DEFAULT ''`);

db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS idx_vouches_guild_user
ON vouches (guild_id, user_id);

CREATE INDEX IF NOT EXISTS idx_reviews_guild_user
ON reviews (guild_id, user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tickets_guild
ON tickets (guild_id, ticket_type, status);

CREATE INDEX IF NOT EXISTS idx_saved_roles_user
ON saved_roles (guild_id, user_id, kind);
`);
}

createBaseSchema();

// ======================================================
// DEFAULTS
// ======================================================
const DEFAULT_COLOR = "#f5c542";

const DEFAULT_CONFIGS = {
branding: {
title: "Middleman Bot",
description: "Server branding.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
help: {
title: "Middleman Bot Help",
description: "Use the command list below.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
welcome: {
title: "Welcome to {server}",
description: "{mention}, you are member **#{memberCount}**.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
setup: {
title: "Setup Panel",
description: "Choose what to configure for this server.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
mmpanel: {
title: "Middleman Request Panel",
description: "Click the button below to open a middleman ticket.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
support: {
title: "Support Panel",
description: "Make ticket for help.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
ticket_panel: {
title: "Middleman Ticket",
description: "Ticket panel.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
support_ticket_panel: {
title: "Support Ticket",
description: "Support ticket panel.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
confirm: {
title: "Confirm Trade",
description: "Pressing confirm means both traders agree to the trade.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
mmfee: {
title: "MM Fee",
description: "Choose how the fee is split.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
mercy: {
title: "Mercy",
description: "Accept mercy or decline twice for the configured action.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
mminfo: {
title: "How Middleman Works",
description: "The middleman secures the trade between both traders and confirms each step inside the ticket.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
mminfo2: {
title: "Middleman Info",
description: "Middleman commands can be used by the configured middleman command role.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
faq: {
title: "FAQ",
description: "Frequently asked questions.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
tos: {
title: "Terms of Service",
description: "Terms of service for this server.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
ask: {
title: "Question",
description: "",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
avatar: {
title: "Avatar",
description: "",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
serverinfo: {
title: "Server Info",
description: "Full server information.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
lookup: {
title: "Roblox Lookup",
description: "Roblox user lookup.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
stats: {
title: "Bot Stats",
description: "Bot statistics.",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
vouch: {
title: "Vouch Added",
description: "",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
review: {
title: "Review Added",
description: "",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
leaderboard: {
title: "Leaderboard",
description: "",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
profile: {
title: "Profile",
description: "",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
w: {
title: "User Info",
description: "",
image: "",
thumbnail: "",
color: DEFAULT_COLOR,
},
};

const DEFAULT_BUTTONS = {
ticket: {
claim: "Claim",
unclaim: "Unclaim",
add: "Add User",
transfer: "Transfer",
close: "Close",
},
control: {
fee: "Fee",
confirm: "Confirm",
summary: "Summary",
info: "Ticket Info",
info2: "MM Info",
mercy: "Mercy",
},
confirm: {
yes: "Confirm",
no: "Cancel",
},
fee: {
fifty: "50/50",
full: "100%",
},
mercy: {
accept: "Accept Mercy",
decline: "Decline",
},
panel: {
open: "Open Middleman Ticket",
support: "Open Support Ticket",
},
};

const DEFAULT_DROPDOWN = [
{ label: "Roblox Trade", value: "roblox", emoji: "🎮", description: "Roblox trade" },
{ label: "Account Trade", value: "account", emoji: "🔑", description: "Account trade" },
{ label: "Cash Trade", value: "cash", emoji: "💵", description: "Cash trade" },
];

const HARD_CODED_NON_REVAMP = new Set([
"ticketinfo",
"mminfo",
"mminfo2",
"mmfee",
"confirm",
"mercy",
"vouch",
"setvouches",
"review",
"leaderboard",
"profile",
"w",
"bye",
"unbye",
"stfu",
"unstfu",
"zap",
"roleadd",
"roleremove",
"demote",
"undemote",
"trip",
"canceltrip",
"setbotstats",
"setbotowner",
]);

const REVAMP_META = {
branding: {
title: "Branding",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit branding. Title = bot display text, description = short bio, image = banner URL, thumbnail = logo URL, color = hex.",
},
help: {
title: "Help",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit the help embed.",
},
welcome: {
title: "Welcome",
fields: ["title", "description", "color"],
help: "Edit welcome title and description only. Use {mention}, {server}, {memberCount}.",
},
mmpanel: {
title: "MM Panel",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit middleman request panel.",
},
support: {
title: "Support Panel",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit support panel.",
},
ticket_panel: {
title: "Ticket Panel",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit middleman ticket embed.",
},
support_ticket_panel: {
title: "Support Ticket Panel",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit support ticket embed.",
},
confirm: {
title: "Confirm",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit confirm embed.",
},
mmfee: {
title: "MM Fee",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit fee embed.",
},
mercy: {
title: "Mercy",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit mercy embed.",
},
mminfo: {
title: "MM Info",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit middleman info guide.",
},
faq: {
title: "FAQ",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit FAQ embed.",
},
tos: {
title: "TOS",
fields: ["title", "description", "image", "thumbnail", "color"],
help: "Edit TOS embed.",
},
buttons: {
title: "Buttons",
fields: [],
help: "Edit button labels by text wizard.",
},
dropdown: {
title: "Dropdown",
fields: [],
help: "Edit trade type dropdown by text wizard.",
},
};

function ensureGuildConfigDefaults(guildId) {
for (const [section, cfg] of Object.entries(DEFAULT_CONFIGS)) {
db.prepare(`
INSERT OR IGNORE INTO configs (guild_id, section, title, description, image, thumbnail, color)
VALUES (?, ?, ?, ?, ?, ?, ?)
`).run(guildId, section, cfg.title, cfg.description, cfg.image, cfg.thumbnail, cfg.color);
}

db.prepare(`
INSERT OR IGNORE INTO config_extra (guild_id, key, json)
VALUES (?, 'buttons', ?)
`).run(guildId, JSON.stringify(DEFAULT_BUTTONS));

db.prepare(`
INSERT OR IGNORE INTO config_extra (guild_id, key, json)
VALUES (?, 'dropdown', ?)
`).run(guildId, JSON.stringify(DEFAULT_DROPDOWN));

db.prepare(`
INSERT OR IGNORE INTO config_extra (guild_id, key, json)
VALUES (?, 'branding', ?)
`).run(
guildId,
JSON.stringify({
botName: DEFAULT_CONFIGS.branding.title,
botBio: DEFAULT_CONFIGS.branding.description,
botPfp: DEFAULT_CONFIGS.branding.thumbnail,
botBanner: DEFAULT_CONFIGS.branding.image,
color: DEFAULT_CONFIGS.branding.color,
})
);
}

// ======================================================
// SMALL HELPERS
// ======================================================
function safeJsonParse(value, fallback) {
try {
return JSON.parse(value);
} catch {
return fallback;
}
}

function normalizeColor(input) {
const raw = String(input || "").trim();
if (!raw) return 0xf5c542;
if (/^#?[0-9a-f]{6}$/i.test(raw)) {
return parseInt(raw.replace("#", ""), 16);
}
return 0xf5c542;
}

function clipText(text, max = 4000) {
const str = String(text || "");
if (str.length <= max) return str;
return `${str.slice(0, max - 3)}...`;
}

function discordTimestamp(ts, style = "f") {
const unix = Math.floor(Number(ts || 0) / 1000);
return unix > 0 ? `<t:${unix}:${style}>` : "Unknown";
}

function cleanName(text) {
return String(text || "")
.toLowerCase()
.replace(/[^a-z0-9-]+/g, "-")
.replace(/-+/g, "-")
.replace(/^-|-$/g, "")
.slice(0, 90);
}

function guildKey(guildId) {
return String(guildId || "");
}

function replaceTokens(text, ctx = {}) {
return String(text || "")
.replace(/\{mention\}/gi, ctx.mention || "")
.replace(/\{user\}/gi, ctx.user || "")
.replace(/\{server\}/gi, ctx.server || "")
.replace(/\{memberCount\}/gi, String(ctx.memberCount || ""));
}

function parseKeyValueBlock(text) {
const out = {};
for (const line of String(text || "").split("\n")) {
const idx = line.indexOf(":");
if (idx === -1) continue;
const key = line.slice(0, idx).trim().toLowerCase();
const value = line.slice(idx + 1).trim();
if (key) out[key] = value;
}
return out;
}

function parseButtonsBlock(text) {
const current = JSON.parse(JSON.stringify(DEFAULT_BUTTONS));
const lines = String(text || "").split("\n");

for (const line of lines) {
const idx = line.indexOf(":");
if (idx === -1) continue;
const key = line.slice(0, idx).trim().toLowerCase();
const value = line.slice(idx + 1).trim();
if (!value) continue;

const [group, sub] = key.split(".");
if (current[group] && sub && current[group][sub] !== undefined) {
current[group][sub] = value;
}
}

return current;
}

function parseDropdownBlock(text) {
const lines = String(text || "").split("\n").map((x) => x.trim()).filter(Boolean);
const out = [];

for (const line of lines) {
const [label, value, emoji, description] = line.split("|").map((x) => String(x || "").trim());
if (!label || !value) continue;
out.push({
label: label.slice(0, 100),
value: value.slice(0, 100),
emoji: emoji || undefined,
description: (description || "").slice(0, 100),
});
}

return out.length ? out : DEFAULT_DROPDOWN;
}

// ======================================================
// SETTINGS / CONFIG
// ======================================================
function getSetting(guildId, key, fallback = "") {
const row = db.prepare(`SELECT value FROM settings WHERE guild_id=? AND key=?`).get(guildId, key);
return row ? row.value : fallback;
}

function setSetting(guildId, key, value) {
db.prepare(`
INSERT INTO settings (guild_id, key, value)
VALUES (?, ?, ?)
ON CONFLICT(guild_id, key)
DO UPDATE SET value=excluded.value
`).run(guildId, key, String(value ?? ""));
}

function getSettings(guildId) {
const rows = db.prepare(`SELECT key, value FROM settings WHERE guild_id=?`).all(guildId);
const out = {};
for (const row of rows) out[row.key] = row.value;
return out;
}

function getConfig(guildId, section) {
ensureGuildConfigDefaults(guildId);
const row = db.prepare(`SELECT * FROM configs WHERE guild_id=? AND section=?`).get(guildId, section);
return row || DEFAULT_CONFIGS[section] || null;
}

function updateConfig(guildId, section, patch = {}) {
ensureGuildConfigDefaults(guildId);
const current = getConfig(guildId, section) || {};

db.prepare(`
INSERT INTO configs (guild_id, section, title, description, image, thumbnail, color)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(guild_id, section)
DO UPDATE SET
title=excluded.title,
description=excluded.description,
image=excluded.image,
thumbnail=excluded.thumbnail,
color=excluded.color
`).run(
guildId,
section,
patch.title !== undefined ? String(patch.title || "") : String(current.title || ""),
patch.description !== undefined ? String(patch.description || "") : String(current.description || ""),
patch.image !== undefined ? String(patch.image || "") : String(current.image || ""),
patch.thumbnail !== undefined ? String(patch.thumbnail || "") : String(current.thumbnail || ""),
patch.color !== undefined ? String(patch.color || "") : String(current.color || "")
);
}

function getConfigExtra(guildId, key, fallback = {}) {
ensureGuildConfigDefaults(guildId);
const row = db.prepare(`SELECT json FROM config_extra WHERE guild_id=? AND key=?`).get(guildId, key);
if (!row) return fallback;
return safeJsonParse(row.json, fallback);
}

function updateConfigExtra(guildId, key, value) {
db.prepare(`
INSERT INTO config_extra (guild_id, key, json)
VALUES (?, ?, ?)
ON CONFLICT(guild_id, key)
DO UPDATE SET json=excluded.json
`).run(guildId, key, JSON.stringify(value || {}));
}

// ======================================================
// OWNER / BOT ADMIN PER SERVER
// ======================================================
function isGlobalOwnerUser(userId) {
return OWNER_IDS.includes(String(userId));
}

function getGuildBotOwnerId(guildId) {
return getSetting(guildId, "bot_owner", "");
}

function setGuildBotOwnerOnce(guildId, userId) {
const existing = getGuildBotOwnerId(guildId);
if (existing) {
return { ok: false, msg: "This server already has a bot owner.", ownerId: existing };
}

setSetting(guildId, "bot_owner", String(userId));
return { ok: true, msg: "Bot owner set.", ownerId: String(userId) };
}

function isGuildBotOwnerId(guildId, userId) {
return String(getGuildBotOwnerId(guildId) || "") === String(userId || "");
}

function isGuildBotOwner(member) {
if (!member?.guild) return false;
return isGuildBotOwnerId(member.guild.id, member.id);
}

function getGuildBotAdmins(guildId) {
const json = getSetting(guildId, "bot_admins", "[]");
const parsed = safeJsonParse(json, []);
return Array.isArray(parsed) ? parsed.map(String) : [];
}

function addGuildBotAdmin(guildId, userId) {
const ownerId = getGuildBotOwnerId(guildId);
if (!ownerId) return { ok: false, msg: "Set a bot owner first." };
if (String(ownerId) === String(userId)) return { ok: false, msg: "Bot owner is already highest access." };

const current = new Set(getGuildBotAdmins(guildId));
current.add(String(userId));
setSetting(guildId, "bot_admins", JSON.stringify([...current]));
return { ok: true, msg: "Bot admin added." };
}

function removeGuildBotAdmin(guildId, userId) {
const ownerId = getGuildBotOwnerId(guildId);
if (String(ownerId) === String(userId)) return { ok: false, msg: "Bot owner cannot be removed." };

const current = new Set(getGuildBotAdmins(guildId));
current.delete(String(userId));
setSetting(guildId, "bot_admins", JSON.stringify([...current]));
return { ok: true, msg: "Bot admin removed." };
}

function isGuildBotAdmin(member) {
if (!member?.guild) return false;
return getGuildBotAdmins(member.guild.id).includes(String(member.id));
}

function canUseBotManagement(member) {
if (!member) return false;
if (isGlobalOwnerUser(member.id)) return true;
if (isGuildBotOwner(member)) return true;
if (isGuildBotAdmin(member)) return true;
return false;
}

function canUseAdminOnlyRoleCommand(member) {
return canUseBotManagement(member);
}

function canUseTripCommand(member) {
return !!member;
}

function canUseBanLikeCommand(member) {
if (!member) return false;
if (canUseBotManagement(member)) return true;
return member.permissions.has(PermissionsBitField.Flags.BanMembers);
}

function canUseTimeoutLikeCommand(member) {
if (!member) return false;
if (canUseBotManagement(member)) return true;
return member.permissions.has(PermissionsBitField.Flags.ModerateMembers);
}

function canUseKickLikeCommand(member) {
if (!member) return false;
if (canUseBotManagement(member)) return true;
return member.permissions.has(PermissionsBitField.Flags.KickMembers);
}

function canUseManageRolesLikeCommand(member) {
if (!member) return false;
if (canUseBotManagement(member)) return true;
return member.permissions.has(PermissionsBitField.Flags.ManageRoles);
}

// ======================================================
// BRANDING / STATUS
// ======================================================
function getGuildBranding(guildId) {
ensureGuildConfigDefaults(guildId);
const cfg = getConfig(guildId, "branding") || {};
const extra = getConfigExtra(guildId, "branding", {});
return {
botName: extra.botName || cfg.title || "Middleman Bot",
botBio: extra.botBio || cfg.description || "",
botPfp: extra.botPfp || cfg.thumbnail || "",
botBanner: extra.botBanner || cfg.image || "",
color: extra.color || cfg.color || DEFAULT_COLOR,
};
}

async function applyGuildBranding(guild) {
const branding = getGuildBranding(guild.id);
if (guild.members.me && branding.botName) {
await guild.members.me.setNickname(branding.botName.slice(0, 32)).catch(() => {});
}
}

function buildEmbed(guildId, section, overrides = {}, ctx = {}) {
const cfg = getConfig(guildId, section) || {};
const branding = getGuildBranding(guildId);

const title = replaceTokens(overrides.title ?? cfg.title ?? "", ctx);
const description = replaceTokens(overrides.description ?? cfg.description ?? "", ctx);
const image = overrides.image ?? cfg.image ?? "";
const thumbnail = overrides.thumbnail ?? cfg.thumbnail ?? branding.botPfp ?? "";
const color = overrides.color ?? cfg.color ?? branding.color ?? DEFAULT_COLOR;

const embed = new EmbedBuilder()
.setColor(normalizeColor(color))
.setTitle(clipText(title, 256))
.setDescription(clipText(description, 4096))
.setFooter({ text: branding.botName || "Middleman Bot" });

if (thumbnail) embed.setThumbnail(thumbnail);
if (image) embed.setImage(image);

return embed;
}

function normalizeStatusInput(input) {
const raw = String(input || "").toLowerCase().trim();
if (raw === "online") return "online";
if (raw === "idle") return "idle";
if (raw === "dnd" || raw === "donotdisturb" || raw === "do-not-disturb") return "dnd";
if (raw === "invisible" || raw === "offline") return "invisible";
return null;
}

function getGlobalBotStatus() {
return getSetting("__global__", "bot_status", "online") || "online";
}

async function setGlobalBotStatus(status) {
setSetting("__global__", "bot_status", status);
if (!client.user) return;

await client.user.setPresence({
status: status === "invisible" ? "invisible" : status,
activities: [{ name: `${PREFIX}help`, type: ActivityType.Watching }],
});
}

// ======================================================
// REPUTATION
// ======================================================
function getVouches(guildId, userId) {
const row = db
.prepare(`SELECT amount FROM vouches WHERE guild_id=? AND user_id=?`)
.get(guildKey(guildId), String(userId));
return row?.amount || 0;
}

function setVouches(guildId, userId, amount) {
const finalAmount = Math.max(0, parseInt(amount, 10) || 0);

db.prepare(`
INSERT INTO vouches (guild_id, user_id, amount)
VALUES (?, ?, ?)
ON CONFLICT(guild_id, user_id)
DO UPDATE SET amount=excluded.amount
`).run(guildKey(guildId), String(userId), finalAmount);

return finalAmount;
}

function addVouch(guildId, userId) {
db.prepare(`
INSERT INTO vouches (guild_id, user_id, amount)
VALUES (?, ?, 1)
ON CONFLICT(guild_id, user_id)
DO UPDATE SET amount = amount + 1
`).run(guildKey(guildId), String(userId));

return getVouches(guildId, userId);
}

function getTopVouches(guildId, limit = 10) {
return db.prepare(`
SELECT user_id, amount
FROM vouches
WHERE guild_id=?
ORDER BY amount DESC, user_id ASC
LIMIT ?
`).all(guildKey(guildId), Math.max(1, Number(limit) || 10));
}

function addReview(guildId, userId, reviewerId, message, image = "") {
db.prepare(`
INSERT INTO reviews (guild_id, user_id, reviewer_id, message, image, created_at)
VALUES (?, ?, ?, ?, ?, ?)
`).run(
guildKey(guildId),
String(userId),
String(reviewerId),
String(message || ""),
String(image || ""),
Date.now()
);
}

function getReviews(guildId, userId, limit = 5) {
return db.prepare(`
SELECT *
FROM reviews
WHERE guild_id=? AND user_id=?
ORDER BY created_at DESC, id DESC
LIMIT ?
`).all(guildKey(guildId), String(userId), Math.max(1, Number(limit) || 5));
}

function getRank(vouches) {
const total = Number(vouches || 0);
if (total >= 100) return "Legend";
if (total >= 50) return "Elite";
if (total >= 25) return "Trusted";
if (total >= 10) return "Known";
if (total >= 1) return "Starter";
return "Unranked";
}

function getProgressBar(vouches) {
const total = Math.max(0, Number(vouches || 0));
const cap = 25;
const filled = Math.min(10, Math.round((total / cap) * 10));
return `${"█".repeat(filled)}${"░".repeat(10 - filled)} ${total}/${cap}`;
}

function formatMemberRolesForEmbed(member) {
const roles = member.roles.cache
.filter((r) => r.id !== member.guild.id)
.sort((a, b) => b.position - a.position)
.map((r) => `<@&${r.id}>`);
return roles.length ? roles.join(", ") : "None";
}

function formatPermissions(member, limit = 18) {
const perms = member.permissions.toArray();
return perms.length ? perms.slice(0, limit).join(", ") : "None";
}

async function buildProfileEmbed(guild, userId) {
const user = await client.users.fetch(userId).catch(() => null);
const member = await guild.members.fetch(userId).catch(() => null);
const total = getVouches(guild.id, userId);
const rank = getRank(total);
const reviews = getReviews(guild.id, userId, 5);

const reviewText = reviews.length
? reviews.map((r) => `• ${clipText(r.message, 80)} — <@${r.reviewer_id}>`).join("\n")
: "No reviews yet.";

const embed = buildEmbed(guild.id, "profile", {
title: `${user?.username || "User"} Profile`,
description: "User reputation and info.",
});

if (user) embed.setThumbnail(user.displayAvatarURL({ size: 1024 }));

embed.addFields(
{ name: "Vouches", value: `${total}\n${getProgressBar(total)}`, inline: true },
{ name: "Rank", value: rank, inline: true },
{
name: "Roles",
value: clipText(member ? formatMemberRolesForEmbed(member) : "None", 1024),
inline: false,
},
{
name: "Permissions",
value: clipText(member ? formatPermissions(member, 18) : "None", 1024),
inline: false,
},
{
name: "Reviews",
value: clipText(reviewText, 1024),
inline: false,
}
);

return embed;
}

async function buildWhoEmbed(guild, userId) {
const user = await client.users.fetch(userId).catch(() => null);
const member = await guild.members.fetch(userId).catch(() => null);
const total = getVouches(guild.id, userId);

const embed = buildEmbed(guild.id, "w", {
title: user?.username || "User",
description: "User information and reputation.",
});

if (user) embed.setThumbnail(user.displayAvatarURL({ size: 1024 }));

embed.addFields(
{ name: "Vouches", value: `${total}`, inline: true },
{ name: "Created", value: user ? discordTimestamp(user.createdTimestamp, "f") : "Unknown", inline: true },
{ name: "Joined", value: member?.joinedTimestamp ? discordTimestamp(member.joinedTimestamp, "f") : "Not in server", inline: true },
{
name: "Roles",
value: clipText(member ? formatMemberRolesForEmbed(member) : "None", 1024),
inline: false,
},
{
name: "Permissions",
value: clipText(member ? formatPermissions(member, 18) : "None", 1024),
inline: false,
}
);

return embed;
}

// ======================================================
// LOGS / GUIDES / REVAMP HELPERS
// ======================================================
async function sendLog(guild, text) {
const settings = getSettings(guild.id);
if (!settings?.log_channel) return null;

const channel = await guild.channels.fetch(settings.log_channel).catch(() => null);
if (!channel || !channel.isTextBased()) return null;

return channel.send({
embeds: [
buildEmbed(guild.id, "stats", {
title: "Log",
description: String(text || ""),
}),
],
}).catch(() => null);
}

function buildWelcomeGuideEmbed(guildId) {
return buildEmbed(guildId, "welcome", {
title: "Welcome Setup",
description: [
"How welcomeset works:",
"",
`1. Use \`${PREFIX}welcomeset\``,
"2. Pick the welcome channel",
"3. New users will be pinged there automatically",
"4. Default message shows server name and member number",
"",
"Tokens you can use in revamp welcome title/description:",
"{mention}",
"{server}",
"{memberCount}",
"",
"Example title:",
"Welcome to {server}",
"",
"Example description:",
"{mention}, you are member #{memberCount}.",
].join("\n"),
});
}

function buildSupportGuideEmbed(guildId) {
return buildEmbed(guildId, "support", {
title: "Support Setup",
description: [
"How support works:",
"",
`1. Use \`${PREFIX}support\` to post the support panel`,
"2. Users click the button to create a support ticket",
"3. The support role gets pinged in the new ticket",
"4. Support staff can claim, add users, transfer, and close",
].join("\n"),
});
}

function getRevampMeta(section) {
return REVAMP_META[String(section || "").toLowerCase()] || null;
}

function buildGroupMenuRows() {
return [
new ActionRowBuilder().addComponents(
new StringSelectMenuBuilder()
.setCustomId("revamp_group_menu")
.setPlaceholder("Select what to edit")
.addOptions(
{ label: "Branding / UI", value: "brand" },
{ label: "Panels", value: "panels" },
{ label: "Ticket", value: "ticket" },
{ label: "Controls", value: "control" }
)
),
];
}

function buildSectionMenuRows(group) {
const map = {
brand: [
{ label: "Branding", value: "branding" },
{ label: "Help", value: "help" },
{ label: "Welcome", value: "welcome" },
],
panels: [
{ label: "MM Panel", value: "mmpanel" },
{ label: "Support Panel", value: "support" },
{ label: "FAQ", value: "faq" },
{ label: "TOS", value: "tos" },
],
ticket: [
{ label: "MM Ticket Panel", value: "ticket_panel" },
{ label: "Support Ticket Panel", value: "support_ticket_panel" },
{ label: "MM Info", value: "mminfo" },
{ label: "Dropdown", value: "dropdown" },
],
control: [
{ label: "Confirm", value: "confirm" },
{ label: "MM Fee", value: "mmfee" },
{ label: "Mercy", value: "mercy" },
{ label: "Buttons", value: "buttons" },
],
};

return [
new ActionRowBuilder().addComponents(
new StringSelectMenuBuilder()
.setCustomId("revamp_section_menu")
.setPlaceholder("Select section")
.addOptions(...(map[group] || [{ label: "Branding", value: "branding" }]))
),
];
}

function buildRevampModal(section) {
const meta = getRevampMeta(section);
if (!meta || !meta.fields.length) return null;

const modal = new ModalBuilder()
.setCustomId(`revamp_modal_${section}`)
.setTitle(`Edit ${meta.title}`);

for (const field of meta.fields) {
modal.addComponents(
new ActionRowBuilder().addComponents(
new TextInputBuilder()
.setCustomId(field)
.setLabel(field.charAt(0).toUpperCase() + field.slice(1))
.setStyle(field === "description" ? TextInputStyle.Paragraph : TextInputStyle.Short)
.setRequired(false)
)
);
}

return modal;
}

async function runRevampWizard(message, section) {
const key = String(section || "").toLowerCase();
if (HARD_CODED_NON_REVAMP.has(key)) {
return message.reply("❌ That section is code-controlled.");
}

if (key === "buttons") {
const prompt = await message.reply(
[
"Reply with lines like:",
"ticket.claim: Claim",
"ticket.unclaim: Unclaim",
"ticket.add: Add User",
"ticket.transfer: Transfer",
"ticket.close: Close",
].join("\n")
);

const collected = await message.channel.awaitMessages({
filter: (m) => m.author.id === message.author.id,
max: 1,
time: 60_000,
}).catch(() => null);

if (!collected?.first()) return prompt.edit("❌ Timed out.").catch(() => {});
const parsed = parseButtonsBlock(collected.first().content);
updateConfigExtra(message.guild.id, "buttons", parsed);
return message.reply("✅ Buttons updated.");
}

if (key === "dropdown") {
const prompt = await message.reply(
[
"Reply with one option per line:",
"Roblox Trade | roblox | 🎮 | Roblox trade",
"Account Trade | account | 🔑 | Account trade",
].join("\n")
);

const collected = await message.channel.awaitMessages({
filter: (m) => m.author.id === message.author.id,
max: 1,
time: 60_000,
}).catch(() => null);

if (!collected?.first()) return prompt.edit("❌ Timed out.").catch(() => {});
const parsed = parseDropdownBlock(collected.first().content);
updateConfigExtra(message.guild.id, "dropdown", parsed);
return message.reply("✅ Dropdown updated.");
}

const meta = getRevampMeta(key);
if (!meta) return message.reply("❌ Unknown section.");

const lines = ["Reply with lines like:"];
for (const f of meta.fields) lines.push(`${f}: value`);
const prompt = await message.reply(lines.join("\n"));

const collected = await message.channel.awaitMessages({
filter: (m) => m.author.id === message.author.id,
max: 1,
time: 60_000,
}).catch(() => null);

if (!collected?.first()) return prompt.edit("❌ Timed out.").catch(() => {});

const data = parseKeyValueBlock(collected.first().content);
const patch = {};
for (const field of meta.fields) {
if (data[field] !== undefined) patch[field] = data[field];
}

updateConfig(message.guild.id, key, patch);

if (key === "branding") {
const current = getConfigExtra(message.guild.id, "branding", {});
updateConfigExtra(message.guild.id, "branding", {
...current,
botName: patch.title ?? current.botName,
botBio: patch.description ?? current.botBio,
botBanner: patch.image ?? current.botBanner,
botPfp: patch.thumbnail ?? current.botPfp,
color: patch.color ?? current.color,
});
await applyGuildBranding(message.guild).catch(() => {});
}

return message.reply("✅ Updated.");
}

// ======================================================
// SETUP / BUTTONS / DROPDOWN
// ======================================================
function setupRows() {
return [
new ActionRowBuilder().addComponents(
new StringSelectMenuBuilder()
.setCustomId("setup_menu")
.setPlaceholder("Choose what to setup")
.addOptions(
{ label: "Ticket Category", value: "category" },
{ label: "Request Channel", value: "request" },
{ label: "Log Channel", value: "log" },
{ label: "Welcome Channel", value: "welcome" },
{ label: "Middleman Ticket Role", value: "mmrole" },
{ label: "Middleman Command Role", value: "mmcmdrole" },
{ label: "Support Role", value: "supportrole" },
{ label: "Mercy Role", value: "mercy" },
{ label: "Client Role", value: "clientrole" },
{ label: "Protected Roles", value: "protected" }
)
),
];
}

function getButtonUI(guildId) {
const ui = getConfigExtra(guildId, "buttons", DEFAULT_BUTTONS);
return {
ticket: { ...DEFAULT_BUTTONS.ticket, ...(ui.ticket || {}) },
control: { ...DEFAULT_BUTTONS.control, ...(ui.control || {}) },
confirm: { ...DEFAULT_BUTTONS.confirm, ...(ui.confirm || {}) },
fee: { ...DEFAULT_BUTTONS.fee, ...(ui.fee || {}) },
mercy: { ...DEFAULT_BUTTONS.mercy, ...(ui.mercy || {}) },
panel: { ...DEFAULT_BUTTONS.panel, ...(ui.panel || {}) },
};
}

function getDropdownOptions(guildId) {
const raw = getConfigExtra(guildId, "dropdown", DEFAULT_DROPDOWN);
const list = Array.isArray(raw) && raw.length ? raw : DEFAULT_DROPDOWN;

return list.slice(0, 25).map((opt) => {
const item = {
label: String(opt.label || "Trade").slice(0, 100),
value: String(opt.value || "trade").slice(0, 100),
description: String(opt.description || "").slice(0, 100),
};
if (opt.emoji) item.emoji = opt.emoji;
return item;
});
}

function ticketButtons(guildId) {
const ui = getButtonUI(guildId);
return [
new ActionRowBuilder().addComponents(
new ButtonBuilder().setCustomId("claim").setLabel(ui.ticket.claim).setStyle(ButtonStyle.Success),
new ButtonBuilder().setCustomId("unclaim").setLabel(ui.ticket.unclaim).setStyle(ButtonStyle.Secondary),
new ButtonBuilder().setCustomId("add_user").setLabel(ui.ticket.add).setStyle(ButtonStyle.Primary),
new ButtonBuilder().setCustomId("transfer").setLabel(ui.ticket.transfer).setStyle(ButtonStyle.Secondary),
new ButtonBuilder().setCustomId("close_ticket").setLabel(ui.ticket.close).setStyle(ButtonStyle.Danger)
),
];
}

function feeButtons(guildId) {
const ui = getButtonUI(guildId);
return [
new ActionRowBuilder().addComponents(
new ButtonBuilder().setCustomId("fee_5050").setLabel(ui.fee.fifty).setStyle(ButtonStyle.Primary),
new ButtonBuilder().setCustomId("fee_100").setLabel(ui.fee.full).setStyle(ButtonStyle.Success)
),
];
}

function confirmButtons(guildId) {
const ui = getButtonUI(guildId);
return [
new ActionRowBuilder().addComponents(
new ButtonBuilder().setCustomId("confirm_yes").setLabel(ui.confirm.yes).setStyle(ButtonStyle.Success),
new ButtonBuilder().setCustomId("confirm_no").setLabel(ui.confirm.no).setStyle(ButtonStyle.Danger)
),
];
}

// ======================================================
// TICKET / MM HELPERS
// ======================================================
function getTicketBaseRoleId(guildId, type) {
const settings = getSettings(guildId);
if (String(type || "").toLowerCase() === "support") return settings.support_role || "";
return settings.mm_role || "";
}

function getClientRoleId(guildId) {
const settings = getSettings(guildId) || {};
return settings.client_role || "";
}

async function getClientRole(guild) {
const roleId = getClientRoleId(guild.id);
if (!roleId) return null;
return guild.roles.cache.get(roleId) || await guild.roles.fetch(roleId).catch(() => null);
}

async function grantMercyClientRole(guild, userIds = []) {
const role = await getClientRole(guild);
if (!role) {
return {
ok: false,
msg: "Client role is not set.",
role: null,
added: [],
failed: [],
};
}

const me = guild.members.me;
if (!me) {
return {
ok: false,
msg: "Bot member cache not ready.",
role,
added: [],
failed: [],
};
}

if (role.position >= me.roles.highest.position) {
return {
ok: false,
msg: "Bot cannot manage the client role because it is above the bot.",
role,
added: [],
failed: [],
};
}

const uniqueIds = [...new Set(userIds.filter(Boolean))];
const added = [];
const failed = [];

for (const userId of uniqueIds) {
const member = await guild.members.fetch(userId).catch(() => null);
if (!member) {
failed.push(userId);
continue;
}

if (member.roles.cache.has(role.id)) {
added.push(userId);
continue;
}

const ok = await member.roles.add(role).then(() => true).catch(() => false);
if (ok) added.push(userId);
else failed.push(userId);
}

return {
ok: added.length > 0,
msg: added.length ? "Client role granted." : "No users were given the client role.",
role,
added,
failed,
};
}

function canUseMMPanelCommands(member) {
if (!member?.guild) return false;
const settings = getSettings(member.guild.id);
const roleId = settings.mm_command_role || "";
return !!roleId && member.roles.cache.has(roleId);
}

function canUseTicketStaffRole(member, ticketType = "manual") {
if (!member?.guild) return false;
const roleId = getTicketBaseRoleId(member.guild.id, ticketType);
return !!roleId && member.roles.cache.has(roleId);
}

function isTicketChannel(channel) {
return !!db.prepare(`SELECT channel_id FROM tickets WHERE channel_id=?`).get(channel.id);
}

function getTicketRecord(channelId) {
return db.prepare(`SELECT * FROM tickets WHERE channel_id=?`).get(String(channelId));
}

function getTradeRecord(channelId) {
return db.prepare(`SELECT * FROM trades WHERE channel_id=?`).get(String(channelId));
}

function claimedMMGuard(member, ticket) {
if (!member || !ticket) return false;
return String(ticket.mm_id || "") === String(member.id);
}

function canManageTicketAsStaff(member, ticket) {
if (!member || !ticket) return false;

if (ticket.mm_id) {
return String(ticket.mm_id) === String(member.id);
}

return canUseTicketStaffRole(member, ticket.ticket_type);
}

function buildGenericMMFeeEmbed(guildId) {
return buildEmbed(guildId, "mmfee", {
title: getConfig(guildId, "mmfee")?.title || "MM Fee",
description:
getConfig(guildId, "mmfee")?.description ||
"Choose the fee split. Outside a ticket this is informational only.",
});
}

function buildGenericConfirmEmbed(guildId) {
return buildEmbed(guildId, "confirm", {
title: getConfig(guildId, "confirm")?.title || "Confirm",
description:
getConfig(guildId, "confirm")?.description ||
"Use this to show the confirm panel. Outside a ticket this will not save trade confirmation data.",
});
}

function buildGenericMercyEmbed(guildId) {
return buildEmbed(guildId, "mercy", {
title: getConfig(guildId, "mercy")?.title || "Mercy",
description:
getConfig(guildId, "mercy")?.description ||
"Use this to show the mercy panel. Inside tickets, accepting mercy can give the configured client role.",
});
}

function buildGenericMMInfoEmbed(guildId) {
return buildEmbed(guildId, "mminfo", {
title: getConfig(guildId, "mminfo")?.title || "Middleman Info",
description:
getConfig(guildId, "mminfo")?.description ||
"Middleman commands can be used outside tickets by the configured middleman command role.",
});
}

async function applyTicketPermissions(channel, guild, ticket, keepBaseRoleVisible) {
const everyoneId = guild.roles.everyone.id;
const baseRoleId = ticket.base_role_id || getTicketBaseRoleId(guild.id, ticket.ticket_type);
const meId = guild.members.me?.id;

const overwrites = [
{
id: everyoneId,
deny: [PermissionsBitField.Flags.ViewChannel],
},
];

if (meId) {
overwrites.push({
id: meId,
allow: [
PermissionsBitField.Flags.ViewChannel,
PermissionsBitField.Flags.SendMessages,
PermissionsBitField.Flags.ReadMessageHistory,
PermissionsBitField.Flags.ManageChannels,
PermissionsBitField.Flags.ManageMessages,
],
});
}

if (ticket.creator_id) {
overwrites.push({
id: ticket.creator_id,
allow: [
PermissionsBitField.Flags.ViewChannel,
PermissionsBitField.Flags.SendMessages,
PermissionsBitField.Flags.ReadMessageHistory,
PermissionsBitField.Flags.AttachFiles,
PermissionsBitField.Flags.EmbedLinks,
],
});
}

if (ticket.added_user_id) {
overwrites.push({
id: ticket.added_user_id,
allow: [
PermissionsBitField.Flags.ViewChannel,
PermissionsBitField.Flags.SendMessages,
PermissionsBitField.Flags.ReadMessageHistory,
PermissionsBitField.Flags.AttachFiles,
PermissionsBitField.Flags.EmbedLinks,
],
});
}

if (ticket.mm_id) {
overwrites.push({
id: ticket.mm_id,
allow: [
PermissionsBitField.Flags.ViewChannel,
PermissionsBitField.Flags.SendMessages,
PermissionsBitField.Flags.ReadMessageHistory,
PermissionsBitField.Flags.AttachFiles,
PermissionsBitField.Flags.EmbedLinks,
PermissionsBitField.Flags.ManageMessages,
PermissionsBitField.Flags.ManageChannels,
],
});
}

if (baseRoleId) {
overwrites.push({
id: baseRoleId,
allow: keepBaseRoleVisible
? [
PermissionsBitField.Flags.ViewChannel,
PermissionsBitField.Flags.SendMessages,
PermissionsBitField.Flags.ReadMessageHistory,
]
: [PermissionsBitField.Flags.ReadMessageHistory],
deny: keepBaseRoleVisible ? [] : [PermissionsBitField.Flags.ViewChannel],
});
}

await channel.permissionOverwrites.set(overwrites).catch(() => {});
}

async function createTicketChannel(guild, creatorId, addedUserId, tradeType, details, image, value) {
ensureGuildConfigDefaults(guild.id);

const creator = await guild.members.fetch(creatorId).catch(() => null);
if (!creator) throw new Error("Creator not found");

const added = addedUserId ? await guild.members.fetch(addedUserId).catch(() => null) : null;
const baseRoleId = getTicketBaseRoleId(guild.id, "middleman");
const categoryId = getSetting(guild.id, "ticket_category", "");

const channelName = cleanName(`mm-${tradeType || "trade"}-${creator.user.username}`) || `mm-ticket-${creator.id}`;

const channel = await guild.channels.create({
name: channelName,
type: ChannelType.GuildText,
parent: categoryId || null,
});

const ticket = {
channel_id: channel.id,
guild_id: guild.id,
creator_id: creator.id,
added_user_id: added?.id || "",
mm_id: "",
ticket_type: String(tradeType || "manual"),
trade_details: details || "",
estimated_value: value || "",
fee_split: "Not set",
claimed_by: "",
status: "open",
base_role_id: baseRoleId || "",
summary_msg: "",
mercy_declines: 0,
created_at: Date.now(),
claimed_at: 0,
};

db.prepare(`
INSERT OR REPLACE INTO tickets (
channel_id, guild_id, creator_id, added_user_id, mm_id, ticket_type, trade_details,
estimated_value, fee_split, claimed_by, status, base_role_id, summary_msg,
mercy_declines, created_at, claimed_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run(
ticket.channel_id,
ticket.guild_id,
ticket.creator_id,
ticket.added_user_id,
ticket.mm_id,
ticket.ticket_type,
ticket.trade_details,
ticket.estimated_value,
ticket.fee_split,
ticket.claimed_by,
ticket.status,
ticket.base_role_id,
ticket.summary_msg,
ticket.mercy_declines,
ticket.created_at,
ticket.claimed_at
);

db.prepare(`
INSERT OR REPLACE INTO trades (
channel_id, guild_id, trader1_id, trader2_id, trade_type, trade_details,
estimated_value, fee_split, trader1_confirmed, trader2_confirmed, summary_msg, created_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '', ?)
`).run(
channel.id,
guild.id,
creator.id,
added?.id || "",
String(tradeType || "manual"),
String(details || ""),
String(value || ""),
"Not set",
Date.now()
);

await applyTicketPermissions(channel, guild, ticket, true);

const mentions = [
baseRoleId ? `<@&${baseRoleId}>` : "",
`<@${creator.id}>`,
added?.id ? `<@${added.id}>` : "",
].filter(Boolean).join(" ");

await channel.send({
content: mentions,
embeds: [
buildEmbed(guild.id, "ticket_panel", {
title: getConfig(guild.id, "ticket_panel")?.title || "Middleman Ticket",
description: getConfig(guild.id, "ticket_panel")?.description || "Ticket panel.",
}),
],
components: ticketButtons(guild.id),
}).catch(() => {});

await sendLog(guild, `Middleman ticket created: ${channel} by <@${creator.id}>`);
return channel;
}

async function createSupportChannel(guild, creatorId, reason = "") {
ensureGuildConfigDefaults(guild.id);

const creator = await guild.members.fetch(creatorId).catch(() => null);
if (!creator) throw new Error("Creator not found");

const baseRoleId = getTicketBaseRoleId(guild.id, "support");
const categoryId = getSetting(guild.id, "ticket_category", "");

const channelName = cleanName(`support-${creator.user.username}`) || `support-${creator.id}`;

const channel = await guild.channels.create({
name: channelName,
type: ChannelType.GuildText,
parent: categoryId || null,
});

const ticket = {
channel_id: channel.id,
guild_id: guild.id,
creator_id: creator.id,
added_user_id: "",
mm_id: "",
ticket_type: "support",
trade_details: reason || "Support request",
estimated_value: "",
fee_split: "Not set",
claimed_by: "",
status: "open",
base_role_id: baseRoleId || "",
summary_msg: "",
mercy_declines: 0,
created_at: Date.now(),
claimed_at: 0,
};

db.prepare(`
INSERT OR REPLACE INTO tickets (
channel_id, guild_id, creator_id, added_user_id, mm_id, ticket_type, trade_details,
estimated_value, fee_split, claimed_by, status, base_role_id, summary_msg,
mercy_declines, created_at, claimed_at
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run(
ticket.channel_id,
ticket.guild_id,
ticket.creator_id,
ticket.added_user_id,
ticket.mm_id,
ticket.ticket_type,
ticket.trade_details,
ticket.estimated_value,
ticket.fee_split,
ticket.claimed_by,
ticket.status,
ticket.base_role_id,
ticket.summary_msg,
ticket.mercy_declines,
ticket.created_at,
ticket.claimed_at
);

await applyTicketPermissions(channel, guild, ticket, true);

const mentions = [
baseRoleId ? `<@&${baseRoleId}>` : "",
`<@${creator.id}>`,
].filter(Boolean).join(" ");

await channel.send({
content: mentions,
embeds: [
buildEmbed(guild.id, "support_ticket_panel", {
title: getConfig(guild.id, "support_ticket_panel")?.title || "Support Ticket",
description: getConfig(guild.id, "support_ticket_panel")?.description || "Support ticket panel.",
}),
],
components: ticketButtons(guild.id),
}).catch(() => {});

await sendLog(guild, `Support ticket created: ${channel} by <@${creator.id}>`);
return channel;
}

async function claimTicket(channel, guild, claimerId) {
const ticket = getTicketRecord(channel.id);
if (!ticket) return { ok: false, msg: "Not a ticket." };

const member = await guild.members.fetch(claimerId).catch(() => null);
if (!member) return { ok: false, msg: "Member not found." };

const baseRoleId = getTicketBaseRoleId(guild.id, ticket.ticket_type);
if (!baseRoleId || !member.roles.cache.has(baseRoleId)) {
return { ok: false, msg: "Only the configured ticket staff role can claim this ticket." };
}

db.prepare(`
UPDATE tickets
SET mm_id=?, claimed_by=?, claimed_at=?, status='claimed'
WHERE channel_id=?
`).run(claimerId, claimerId, Date.now(), channel.id);

const updated = getTicketRecord(channel.id);
await applyTicketPermissions(channel, guild, updated, false);

await channel.send(`✅ Ticket claimed by <@${claimerId}>`).catch(() => {});
await sendLog(guild, `Ticket ${channel} claimed by <@${claimerId}>`);

return { ok: true, msg: `Ticket claimed by <@${claimerId}>.` };
}

async function unclaimTicket(channel, guild) {
const ticket = getTicketRecord(channel.id);
if (!ticket) return { ok: false, msg: "Not a ticket." };

db.prepare(`
UPDATE tickets
SET mm_id='', claimed_by='', claimed_at=0, status='open'
WHERE channel_id=?
`).run(channel.id);

const updated = getTicketRecord(channel.id);
await applyTicketPermissions(channel, guild, updated, true);

await channel.send(`✅ Ticket unclaimed.`).catch(() => {});
await sendLog(guild, `Ticket ${channel} unclaimed`);

return { ok: true, msg: "Ticket unclaimed." };
}

async function addUserToTicket(channel, guild, userId) {
const ticket = getTicketRecord(channel.id);
if (!ticket) return { ok: false, msg: "Not a ticket." };

const member = await guild.members.fetch(userId).catch(() => null);
if (!member) return { ok: false, msg: "User not found." };

db.prepare(`UPDATE tickets SET added_user_id=? WHERE channel_id=?`).run(userId, channel.id);
db.prepare(`UPDATE trades SET trader2_id=? WHERE channel_id=?`).run(userId, channel.id);

const updated = getTicketRecord(channel.id);
await applyTicketPermissions(channel, guild, updated, !updated.mm_id);

await channel.send(`✅ <@${userId}> has been added to this ticket.`).catch(() => {});
await sendLog(guild, `<@${userId}> added to ${channel}`);

return { ok: true, msg: `<@${userId}> has been added to this ticket.` };
}

async function transferMM(channel, guild, userId) {
const ticket = getTicketRecord(channel.id);
if (!ticket) return { ok: false, msg: "Not a ticket." };

const member = await guild.members.fetch(userId).catch(() => null);
if (!member) return { ok: false, msg: "User not found." };

const baseRoleId = getTicketBaseRoleId(guild.id, ticket.ticket_type);
if (!baseRoleId || !member.roles.cache.has(baseRoleId)) {
return { ok: false, msg: "That user does not have the correct ticket staff role." };
}

db.prepare(`
UPDATE tickets
SET mm_id=?, claimed_by=?, claimed_at=?, status='claimed'
WHERE channel_id=?
`).run(userId, userId, Date.now(), channel.id);

const updated = getTicketRecord(channel.id);
await applyTicketPermissions(channel, guild, updated, false);

await channel.send(`✅ Ticket transferred to <@${userId}>.`).catch(() => {});
await sendLog(guild, `Ticket ${channel} transferred to <@${userId}>`);

return { ok: true, msg: `Ticket transferred to <@${userId}>.` };
}

async function setFee(channel, fee) {
db.prepare(`UPDATE tickets SET fee_split=? WHERE channel_id=?`).run(fee, channel.id);
db.prepare(`UPDATE trades SET fee_split=? WHERE channel_id=?`).run(fee, channel.id);
}

async function confirmTrade(channel, guild, userId, accepted) {
const ticket = getTicketRecord(channel.id);
const trade = getTradeRecord(channel.id);

if (!ticket || !trade) return { ok: false, msg: "This is not a trade ticket." };

const trader1 = String(trade.trader1_id || ticket.creator_id || "");
const trader2 = String(trade.trader2_id || ticket.added_user_id || "");

if (![trader1, trader2].includes(String(userId))) {
return { ok: false, msg: "Only trader 1 or trader 2 can use confirm." };
}

if (String(userId) === trader1) {
db.prepare(`UPDATE trades SET trader1_confirmed=? WHERE channel_id=?`).run(accepted ? 1 : 0, channel.id);
} else {
db.prepare(`UPDATE trades SET trader2_confirmed=? WHERE channel_id=?`).run(accepted ? 1 : 0, channel.id);
}

await channel.send(
accepted ? `✅ <@${userId}> confirmed` : `❌ <@${userId}> didn't confirm`
).catch(() => {});

await sendLog(guild, `${accepted ? "Confirmed" : "Declined"} trade in ${channel} by <@${userId}>`);
return { ok: true, msg: accepted ? "Confirmation saved." : "Decline saved." };
}

function getTradeSummaryDescription(ticket, trade) {
const trader1 = ticket.creator_id ? `<@${ticket.creator_id}>` : "Not set";
const trader2 = ticket.added_user_id ? `<@${ticket.added_user_id}>` : "Not set";
const mm = ticket.mm_id ? `<@${ticket.mm_id}>` : "Unclaimed";

return [
`Middleman: ${mm}`,
`Trader 1: ${trader1}`,
`Trader 2: ${trader2}`,
`Type: ${trade.trade_type || ticket.ticket_type || "Not set"}`,
`Value: ${trade.estimated_value || ticket.estimated_value || "Not set"}`,
`Fee Split: ${trade.fee_split || ticket.fee_split || "Not set"}`,
`Trader 1 Confirmed: ${trade.trader1_confirmed ? "Yes" : "No"}`,
`Trader 2 Confirmed: ${trade.trader2_confirmed ? "Yes" : "No"}`,
"",
`Details:`,
clipText(trade.trade_details || ticket.trade_details || "No details.", 900),
].join("\n");
}

async function buildTradeSummaryEmbed(channel) {
const ticket = getTicketRecord(channel.id);
const trade = getTradeRecord(channel.id);
if (!ticket || !trade) return null;

return buildEmbed(channel.guild.id, "confirm", {
title: "Trade Summary",
description: getTradeSummaryDescription(ticket, trade),
});
}

async function buildTicketInfoEmbed(channel) {
const ticket = getTicketRecord(channel.id);
const trade = getTradeRecord(channel.id);
if (!ticket) return null;

const currentMM = ticket.mm_id ? `<@${ticket.mm_id}>` : "Unclaimed";
const trader1 = ticket.creator_id ? `<@${ticket.creator_id}>` : "Not set";
const trader2 = ticket.added_user_id ? `<@${ticket.added_user_id}>` : "Not set";

return buildEmbed(channel.guild.id, "ticket_panel", {
title: "Ticket Info",
description: [
`Current MM: ${currentMM}`,
`Trader 1: ${trader1}`,
`Trader 2: ${trader2}`,
`Type: ${trade?.trade_type || ticket.ticket_type || "Not set"}`,
`Value: ${trade?.estimated_value || ticket.estimated_value || "Not set"}`,
`Fee: ${trade?.fee_split || ticket.fee_split || "Not set"}`,
"",
`Details:`,
clipText(trade?.trade_details || ticket.trade_details || "No details.", 1200),
].join("\n"),
});
}

async function buildMMInfoGuideEmbed(guildId) {
return buildEmbed(guildId, "mminfo");
}

async function createTranscriptAndClose(channel, guild) {
const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
const lines = [];

if (messages) {
const sorted = [...messages.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
for (const msg of sorted) {
lines.push(
`[${new Date(msg.createdTimestamp).toISOString()}] ${msg.author.tag}: ${msg.content || "[embed/attachment]"}`
);
}
}

const fileName = `${cleanName(channel.name)}-${Date.now()}.txt`;
const filePath = path.join(TRANSCRIPT_DIR, fileName);
fs.writeFileSync(filePath, lines.join("\n") || "No messages saved.");

await sendLog(guild, `Closed ${channel}. Transcript saved as ${fileName}`);
await channel.delete().catch(() => {});
}

// ======================================================
// TRIP / DEMOTE HELPERS
// ======================================================
function getProtectedRoleIds(guildId) {
const raw = getSetting(guildId, "protected_roles", "[]");
const parsed = safeJsonParse(raw, []);
return Array.isArray(parsed) ? parsed.map(String) : [];
}

function getManageableRoleIds(member, roleIds) {
const meHighest = member?.guild?.members?.me?.roles?.highest;
if (!meHighest) return [];

return roleIds.filter((roleId) => {
const role = member.guild.roles.cache.get(roleId);
if (!role) return false;
if (role.managed) return false;
if (role.id === member.guild.id) return false;
return meHighest.comparePositionTo(role) > 0;
});
}

function filterProtectedRoles(member, roleIds) {
const protectedRoles = new Set(getProtectedRoleIds(member.guild.id));
return roleIds.filter((id) => !protectedRoles.has(String(id)));
}

function saveRoles(guildId, userId, roles, kind, untilTs = 0, savedBy = "") {
db.prepare(`DELETE FROM saved_roles WHERE guild_id=? AND user_id=? AND kind=?`)
.run(guildId, String(userId), String(kind));

db.prepare(`
INSERT INTO saved_roles (guild_id, user_id, kind, roles, until_ts, saved_by, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?)
`).run(
guildId,
String(userId),
String(kind),
JSON.stringify(roles || []),
Number(untilTs || 0),
String(savedBy || ""),
Date.now()
);
}

function listActiveTrips(guildId) {
return db.prepare(`
SELECT *
FROM saved_roles
WHERE guild_id=? AND kind='trip'
ORDER BY until_ts ASC, id ASC
`).all(guildId);
}

async function restoreTripRoles(guild, userId) {
const row = db.prepare(`
SELECT *
FROM saved_roles
WHERE guild_id=? AND user_id=? AND kind='trip'
ORDER BY id DESC
LIMIT 1
`).get(guild.id, String(userId));

if (!row) return { ok: false, msg: "No saved trip roles found." };

const member = await guild.members.fetch(userId).catch(() => null);
if (!member) return { ok: false, msg: "User not found." };

const roles = getManageableRoleIds(member, safeJsonParse(row.roles, []));
for (const roleId of roles) {
await member.roles.add(roleId).catch(() => {});
}

db.prepare(`DELETE FROM saved_roles WHERE id=?`).run(row.id);
return { ok: true, msg: "Trip roles restored." };
}

async function restoreSavedRoles(guild, userId, kind) {
const row = db.prepare(`
SELECT *
FROM saved_roles
WHERE guild_id=? AND user_id=? AND kind=?
ORDER BY id DESC
LIMIT 1
`).get(guild.id, String(userId), String(kind));

if (!row) return { ok: false, msg: "No saved roles found." };

const member = await guild.members.fetch(userId).catch(() => null);
if (!member) return { ok: false, msg: "User not found." };

const roles = getManageableRoleIds(member, safeJsonParse(row.roles, []));
for (const roleId of roles) {
await member.roles.add(roleId).catch(() => {});
}

db.prepare(`DELETE FROM saved_roles WHERE id=?`).run(row.id);
return { ok: true, msg: "Saved roles restored." };
}

function canRoleStripTarget(executor, target) {
if (!executor || !target) return { ok: false, msg: "User not found." };
if (target.id === executor.guild.ownerId) return { ok: false, msg: "You cannot use that on the server owner." };

const meHighest = executor.guild.members.me?.roles?.highest;
if (!meHighest) return { ok: false, msg: "Bot role check failed." };
if (target.roles.highest.comparePositionTo(meHighest) >= 0) {
return { ok: false, msg: "Bot cannot manage that user." };
}

if (
!isGlobalOwnerUser(executor.id) &&
!isGuildBotOwner(executor) &&
!isGuildBotAdmin(executor) &&
target.roles.highest.comparePositionTo(executor.roles.highest) >= 0
) {
return { ok: false, msg: "That user is above or equal to you." };
}

return { ok: true, msg: "ok" };
}

// ======================================================
// MODERATION HELPERS
// ======================================================
function canModerateTarget(executor, target, action) {
if (!executor || !target) return { ok: false, msg: "User not found." };

if (target.id === executor.id) {
return { ok: false, msg: "You cannot use that on yourself." };
}

if (target.id === executor.guild.ownerId) {
return { ok: false, msg: "You cannot use that on the server owner." };
}

if (
!isGlobalOwnerUser(executor.id) &&
!isGuildBotOwner(executor) &&
!isGuildBotAdmin(executor) &&
target.roles.highest.comparePositionTo(executor.roles.highest) >= 0
) {
return { ok: false, msg: "That user is above or equal to you." };
}

if (action === "ban" && !target.bannable) {
return { ok: false, msg: "Bot cannot ban that user." };
}

if (action === "kick" && !target.kickable) {
return { ok: false, msg: "Bot cannot kick that user." };
}

if (action === "timeout" && !target.moderatable) {
return { ok: false, msg: "Bot cannot timeout that user." };
}

return { ok: true, msg: "ok" };
}

async function doBan(target, reason) {
return target.ban({ reason });
}

async function doKick(target, reason) {
return target.kick(reason);
}

async function doTimeout(target, durationMs, reason) {
return target.timeout(durationMs, reason);
}

async function clearTimeoutFor(target, reason) {
return target.timeout(null, reason);
}

async function doUnban(guild, userId, reason) {
return guild.members.unban(userId, reason);
}

// ======================================================
// EXTERNAL LOOKUPS
// ======================================================
async function getCoinPrice(symbol) {
const id = String(symbol || "").toLowerCase() === "ltc" ? "litecoin" : "bitcoin";
const res = await fetchCompat(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd`);
const json = await res.json();
return json?.[id]?.usd ?? null;
}

async function lookupRobloxUser(username) {
const search = await fetchCompat("https://users.roblox.com/v1/usernames/users", {
method: "POST",
headers: { "content-type": "application/json" },
body: JSON.stringify({
usernames: [String(username || "")],
excludeBannedUsers: false,
}),
}).then((r) => r.json()).catch(() => null);

const user = search?.data?.[0];
if (!user?.id) return null;

const thumb = await fetchCompat(
`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${user.id}&size=420x420&format=Png&isCircular=false`
).then((r) => r.json()).catch(() => null);

return {
id: user.id,
name: user.name,
displayName: user.displayName,
avatarUrl: thumb?.data?.[0]?.imageUrl || "",
profileUrl: `https://www.roblox.com/users/${user.id}/profile`,
};
}

// ======================================================
// READY / GUILD EVENTS
// ======================================================
async function runTripExpiryLoop() {
setInterval(async () => {
const now = Date.now();
const rows = db.prepare(`
SELECT *
FROM saved_roles
WHERE kind='trip' AND until_ts > 0 AND until_ts <= ?
ORDER BY id ASC
LIMIT 20
`).all(now);

for (const row of rows) {
const guild = client.guilds.cache.get(row.guild_id);
if (!guild) continue;
await restoreTripRoles(guild, row.user_id).catch(() => {});
await sendLog(guild, `Trip expired and roles restored for <@${row.user_id}>`);
}
}, 15_000);
}

client.once("clientReady", async () => {
console.log(`Logged in as ${client.user.tag}`);
await setGlobalBotStatus(getGlobalBotStatus()).catch(() => {});

for (const guild of client.guilds.cache.values()) {
ensureGuildConfigDefaults(guild.id);
await applyGuildBranding(guild).catch(() => {});
}

runTripExpiryLoop();
});

client.on("guildCreate", async (guild) => {
ensureGuildConfigDefaults(guild.id);
await applyGuildBranding(guild).catch(() => {});
});

client.on("guildMemberAdd", async (member) => {
const guildId = member.guild.id;
ensureGuildConfigDefaults(guildId);

const settings = getSettings(guildId);
if (!settings?.welcome_channel) return;

const channel = await member.guild.channels.fetch(settings.welcome_channel).catch(() => null);
if (!channel || !channel.isTextBased()) return;

const ctx = {
mention: `<@${member.id}>`,
user: member.user.username,
server: member.guild.name,
memberCount: member.guild.memberCount,
};

const embed = buildEmbed(guildId, "welcome", {}, ctx);
embed.setThumbnail(member.user.displayAvatarURL({ size: 1024 }));

await channel.send({
content: `<@${member.id}>`,
embeds: [embed],
}).catch(() => {});
});

// ======================================================
// SETUP INTERACTIONS ONLY
// PART 2 SHOULD HANDLE COMMANDS / OTHER BUTTONS
// ======================================================
client.on("interactionCreate", async (i) => {
try {
if (!i.guild) return;
ensureGuildConfigDefaults(i.guild.id);

if (i.isStringSelectMenu() && i.customId === "setup_menu") {
const choice = i.values[0];

if (choice === "category") {
return i.reply({
content: "Select ticket category",
components: [
new ActionRowBuilder().addComponents(
new ChannelSelectMenuBuilder()
.setCustomId("setup_set_category")
.setPlaceholder("Choose category")
.setChannelTypes([ChannelType.GuildCategory])
),
],
flags: MessageFlags.Ephemeral,
});
}

if (choice === "request") {
return i.reply({
content: "Select request channel",
components: [
new ActionRowBuilder().addComponents(
new ChannelSelectMenuBuilder()
.setCustomId("setup_set_request")
.setPlaceholder("Choose request channel")
.setChannelTypes([ChannelType.GuildText])
),
],
flags: MessageFlags.Ephemeral,
});
}

if (choice === "log") {
return i.reply({
content: "Select log channel",
components: [
new ActionRowBuilder().addComponents(
new ChannelSelectMenuBuilder()
.setCustomId("setup_set_log")
.setPlaceholder("Choose log channel")
.setChannelTypes([ChannelType.GuildText])
),
],
flags: MessageFlags.Ephemeral,
});
}

if (choice === "welcome") {
return i.reply({
content: "Select welcome channel",
components: [
new ActionRowBuilder().addComponents(
new ChannelSelectMenuBuilder()
.setCustomId("setup_set_welcome")
.setPlaceholder("Choose welcome channel")
.setChannelTypes([ChannelType.GuildText])
),
],
flags: MessageFlags.Ephemeral,
});
}

if (
choice === "mmrole" ||
choice === "mmcmdrole" ||
choice === "supportrole" ||
choice === "mercy" ||
choice === "clientrole" ||
choice === "protected"
) {
const customId =
choice === "mmrole"
? "setup_set_mmrole"
: choice === "mmcmdrole"
? "setup_set_mmcmdrole"
: choice === "supportrole"
? "setup_set_supportrole"
: choice === "mercy"
? "setup_set_mercy"
: choice === "clientrole"
? "setup_set_clientrole"
: "setup_set_protected";

return i.reply({
content: choice === "protected" ? "Select protected roles" : "Select role",
components: [
new ActionRowBuilder().addComponents(
new RoleSelectMenuBuilder()
.setCustomId(customId)
.setPlaceholder("Choose role(s)")
.setMinValues(1)
.setMaxValues(choice === "protected" ? 10 : 1)
),
],
flags: MessageFlags.Ephemeral,
});
}
}

if (i.isChannelSelectMenu()) {
if (i.customId === "setup_set_category") {
setSetting(i.guildId, "ticket_category", i.values[0]);
return i.reply({ content: "✅ Ticket category set.", flags: MessageFlags.Ephemeral });
}

if (i.customId === "setup_set_request") {
setSetting(i.guildId, "request_channel", i.values[0]);
return i.reply({ content: "✅ Request channel set.", flags: MessageFlags.Ephemeral });
}

if (i.customId === "setup_set_log") {
setSetting(i.guildId, "log_channel", i.values[0]);
return i.reply({ content: "✅ Log channel set.", flags: MessageFlags.Ephemeral });
}

if (i.customId === "setup_set_welcome") {
setSetting(i.guildId, "welcome_channel", i.values[0]);
return i.reply({ content: "✅ Welcome channel set.", flags: MessageFlags.Ephemeral });
}
}

if (i.isRoleSelectMenu()) {
if (i.customId === "setup_set_mmrole") {
setSetting(i.guildId, "mm_role", i.values[0]);
return i.reply({ content: "✅ Middleman ticket role set.", flags: MessageFlags.Ephemeral });
}

if (i.customId === "setup_set_mmcmdrole") {
setSetting(i.guildId, "mm_command_role", i.values[0]);
return i.reply({ content: "✅ Middleman command role set.", flags: MessageFlags.Ephemeral });
}

if (i.customId === "setup_set_supportrole") {
setSetting(i.guildId, "support_role", i.values[0]);
return i.reply({ content: "✅ Support role set.", flags: MessageFlags.Ephemeral });
}

if (i.customId === "setup_set_mercy") {
setSetting(i.guildId, "mercy_role", i.values[0]);
return i.reply({ content: "✅ Mercy role set.", flags: MessageFlags.Ephemeral });
}

if (i.customId === "setup_set_clientrole") {
setSetting(i.guildId, "client_role", i.values[0]);
return i.reply({ content: "✅ Client role set.", flags: MessageFlags.Ephemeral });
}

if (i.customId === "setup_set_protected") {
setSetting(i.guildId, "protected_roles", JSON.stringify(i.values));
return i.reply({ content: "✅ Protected roles saved.", flags: MessageFlags.Ephemeral });
}
}
} catch (err) {
console.error(err);

if (i.deferred || i.replied) {
await i.followUp({
content: `❌ ${err.message || "Interaction failed."}`,
flags: MessageFlags.Ephemeral,
}).catch(() => {});
} else {
await i.reply({
content: `❌ ${err.message || "Interaction failed."}`,
flags: MessageFlags.Ephemeral,
}).catch(() => {});
}
}
});

// ======================================================
// PART 2 GOES UNDER THIS
// DO NOT client.login(...) HERE IF PART 2 DOES IT
// ======================================================
// ======================================================
// PART 2 - FULL COMMANDS / PANELS / INTERACTIONS
// FIXED: MERCY CLIENT ROLE + MM COMMANDS OUTSIDE TICKETS
// ======================================================

function parseCommand(content) {
const noPrefix = content.slice(PREFIX.length).trim();
const parts = noPrefix.split(/\s+/);
const command = (parts.shift() || "").toLowerCase();
return {
command,
args: parts,
rest: noPrefix.slice(command.length).trim(),
};
}

async function resolveUserFromArg(message, raw) {
if (!raw) return null;
const mention = String(raw).match(/^<@!?(\d+)>$/);
const id = mention ? mention[1] : String(raw).replace(/[^\d]/g, "");
if (!id) return null;
return client.users.fetch(id).catch(() => null);
}

async function resolveMemberFromArg(message, raw) {
if (!raw) return null;
const mention = String(raw).match(/^<@!?(\d+)>$/);
const id = mention ? mention[1] : String(raw).replace(/[^\d]/g, "");
if (!id) return null;
return message.guild.members.fetch(id).catch(() => null);
}

function firstMentionedUser(message) {
return message.mentions.users.first() || null;
}

function firstMentionedMember(message) {
return message.mentions.members.first() || null;
}

function firstMentionedRole(message) {
return message.mentions.roles.first() || null;
}

function parseTimeoutParts(args) {
if (!args.length) {
return { durationMs: ms("5m"), reason: "" };
}

const maybeDuration = ms(args[0]);
if (maybeDuration) {
return {
durationMs: maybeDuration,
reason: args.slice(1).join(" ").trim(),
};
}

return {
durationMs: ms("5m"),
reason: args.join(" ").trim(),
};
}

function canManageBotAdmins(member) {
if (!member) return false;
return isGlobalOwnerUser(member.id) || isGuildBotOwner(member);
}

function canOpenBotPanels(member) {
return canUseBotManagement(member);
}

function canUseVisibleBotOwnerTools(member) {
return canUseBotManagement(member);
}

function canUseMMCommandRoleOnly(member) {
return canUseMMPanelCommands(member);
}

function buildAdminsEmbed(guild) {
const ownerId = getGuildBotOwnerId(guild.id);
const admins = getGuildBotAdmins(guild.id);

return buildEmbed(guild.id, "stats", {
title: "Bot Access",
description: [
`Server Bot Owner: ${ownerId ? `<@${ownerId}>` : "Not set"}`,
"",
`Bot Admins:`,
admins.length ? admins.map((id) => `<@${id}>`).join("\n") : "No bot admins set.",
].join("\n"),
});
}

function buildHelpEmbed(guild) {
return buildEmbed(guild.id, "help", {
title: getConfig(guild.id, "help")?.title || "Middleman Bot Help",
description: [
"**SETUP / PANELS**",
`${PREFIX}help`,
`${PREFIX}setup`,
`${PREFIX}welcomeset`,
`${PREFIX}welcomeguide`,
`${PREFIX}supportguide`,
`${PREFIX}mm`,
`${PREFIX}support`,
"",
"**BOT / ACCESS**",
`${PREFIX}admins`,
`${PREFIX}setadmin @user`,
`${PREFIX}removeadmin @user`,
`${PREFIX}setbotstats <online|idle|dnd|invisible>`,
`${PREFIX}revamp`,
`${PREFIX}config`,
"",
"**MIDDLEMAN COMMAND ROLE ONLY**",
`${PREFIX}mmfee`,
`${PREFIX}confirm`,
`${PREFIX}mercy`,
`${PREFIX}mminfo`,
`${PREFIX}mminfo2`,
"",
"**TICKETS**",
`${PREFIX}ticket [@user] [details]`,
`${PREFIX}claim`,
`${PREFIX}unclaim`,
`${PREFIX}add @user`,
`${PREFIX}transfer @user`,
`${PREFIX}summary`,
`${PREFIX}close`,
"",
"**REPUTATION**",
`${PREFIX}vouch @user`,
`${PREFIX}setvouches @user <amount>`,
`${PREFIX}review @user <text>`,
`${PREFIX}leaderboard`,
`${PREFIX}profile [@user]`,
`${PREFIX}vouches [@user]`,
`${PREFIX}w [@user]`,
"",
"**STAFF / MODERATION**",
`${PREFIX}trip @user <time>`,
`${PREFIX}canceltrip @user`,
`${PREFIX}triplist`,
`${PREFIX}demote @user`,
`${PREFIX}undemote @user`,
`${PREFIX}bye @user [reason]`,
`${PREFIX}unbye <userId>`,
`${PREFIX}stfu @user [time] [reason]`,
`${PREFIX}unstfu @user`,
`${PREFIX}zap @user [reason]`,
`${PREFIX}roleadd @user @role`,
`${PREFIX}roleremove @user @role`,
"",
"**UTILITY**",
`${PREFIX}say <text>`,
`${PREFIX}talk <text>`,
`${PREFIX}dm @user <text>`,
`${PREFIX}avatar [@user]`,
`${PREFIX}serverinfo`,
`${PREFIX}lookup <roblox username>`,
`${PREFIX}btc`,
`${PREFIX}ltc`,
`${PREFIX}stats`,
`${PREFIX}faq <text>`,
`${PREFIX}tos <text>`,
`${PREFIX}ask <text>`,
].join("\n"),
});
}

function buildMMPanelRows(guildId) {
const ui = getButtonUI(guildId);
return [
new ActionRowBuilder().addComponents(
new ButtonBuilder()
.setCustomId("panel_open_mm")
.setLabel(ui.panel.open)
.setStyle(ButtonStyle.Primary)
),
];
}

function buildSupportPanelRows(guildId) {
const ui = getButtonUI(guildId);
return [
new ActionRowBuilder().addComponents(
new ButtonBuilder()
.setCustomId("panel_open_support")
.setLabel(ui.panel.support)
.setStyle(ButtonStyle.Primary)
),
];
}

function buildTradeTypeSelectRows(guildId) {
return [
new ActionRowBuilder().addComponents(
new StringSelectMenuBuilder()
.setCustomId("panel_mm_type")
.setPlaceholder("Select trade type")
.addOptions(getDropdownOptions(guildId))
),
];
}

function buildMercyButtons(guildId) {
const ui = getButtonUI(guildId);
return [
new ActionRowBuilder().addComponents(
new ButtonBuilder()
.setCustomId("mercy_accept")
.setLabel(ui.mercy.accept)
.setStyle(ButtonStyle.Success),
new ButtonBuilder()
.setCustomId("mercy_decline")
.setLabel(ui.mercy.decline)
.setStyle(ButtonStyle.Danger)
),
];
}

// fallback-safe helpers in case they are not already present above
function buildGenericMMFeeEmbed(guildId) {
return buildEmbed(guildId, "mmfee", {
title: getConfig(guildId, "mmfee")?.title || "MM Fee",
description:
getConfig(guildId, "mmfee")?.description ||
"Choose the fee split. Outside a ticket this is informational only.",
});
}

function buildGenericConfirmEmbed(guildId) {
return buildEmbed(guildId, "confirm", {
title: getConfig(guildId, "confirm")?.title || "Confirm",
description:
getConfig(guildId, "confirm")?.description ||
"Use this to show the confirm panel. Outside a ticket this will not save trade confirmation data.",
});
}

function buildGenericMercyEmbed(guildId) {
return buildEmbed(guildId, "mercy", {
title: getConfig(guildId, "mercy")?.title || "Mercy",
description:
getConfig(guildId, "mercy")?.description ||
"Use this to show the mercy panel. Inside tickets, accepting mercy can give the configured client role.",
});
}

function buildGenericMMInfoEmbed(guildId) {
return buildEmbed(guildId, "mminfo", {
title: getConfig(guildId, "mminfo")?.title || "Middleman Info",
description:
getConfig(guildId, "mminfo")?.description ||
"Middleman commands can be used outside tickets by the configured middleman command role.",
});
}

async function sendPlainDm(user, text) {
const dm = await user.createDM();
return dm.send({ content: String(text || "") });
}

async function ensureSummaryMessage(channel) {
const ticket = getTicketRecord(channel.id);
const trade = getTradeRecord(channel.id);
if (!ticket || !trade) return null;

const embed = await buildTradeSummaryEmbed(channel);
if (!embed) return null;

const messageId = trade.summary_msg || ticket.summary_msg || "";
if (messageId) {
const existing = await channel.messages.fetch(messageId).catch(() => null);
if (existing) {
await existing.edit({ embeds: [embed] }).catch(() => {});
return existing;
}
}

const created = await channel.send({ embeds: [embed] }).catch(() => null);
if (!created) return null;

db.prepare(`UPDATE trades SET summary_msg=? WHERE channel_id=?`).run(created.id, channel.id);
db.prepare(`UPDATE tickets SET summary_msg=? WHERE channel_id=?`).run(created.id, channel.id);
return created;
}

async function refreshSummaryIfExists(channel) {
const trade = getTradeRecord(channel.id);
const ticket = getTicketRecord(channel.id);
if (!trade && !ticket) return;

const messageId = trade?.summary_msg || ticket?.summary_msg || "";
if (!messageId) return;

const embed = await buildTradeSummaryEmbed(channel);
if (!embed) return;

const existing = await channel.messages.fetch(messageId).catch(() => null);
if (!existing) return;

await existing.edit({ embeds: [embed] }).catch(() => {});
}

// ------------------------------------------------------
// INTERACTIONS
// ------------------------------------------------------
client.on("interactionCreate", async (i) => {
try {
if (!i.guild) return;
ensureGuildConfigDefaults(i.guild.id);

if (i.isButton() && i.customId === "panel_open_mm") {
return i.reply({
content: "Select trade type",
components: buildTradeTypeSelectRows(i.guildId),
flags: MessageFlags.Ephemeral,
});
}

if (i.isButton() && i.customId === "panel_open_support") {
const channel = await createSupportChannel(i.guild, i.user.id, "Support request");
return i.reply({
content: `✅ Support ticket created: ${channel}`,
flags: MessageFlags.Ephemeral,
});
}

if (i.isStringSelectMenu() && i.customId === "panel_mm_type") {
const selected = i.values[0];
const options = getDropdownOptions(i.guildId);
const option = options.find((x) => x.value === selected);

const modal = new ModalBuilder()
.setCustomId(`ticket_create_modal_${selected}`)
.setTitle(option?.label || "Create Ticket")
.addComponents(
new ActionRowBuilder().addComponents(
new TextInputBuilder()
.setCustomId("other_user")
.setLabel("Other trader @mention or ID (optional)")
.setStyle(TextInputStyle.Short)
.setRequired(false)
),
new ActionRowBuilder().addComponents(
new TextInputBuilder()
.setCustomId("details")
.setLabel("Trade details")
.setStyle(TextInputStyle.Paragraph)
.setRequired(true)
),
new ActionRowBuilder().addComponents(
new TextInputBuilder()
.setCustomId("value")
.setLabel("Estimated value")
.setStyle(TextInputStyle.Short)
.setRequired(false)
)
);

return i.showModal(modal);
}

if (i.isModalSubmit() && i.customId.startsWith("ticket_create_modal_")) {
const tradeType = i.customId.replace("ticket_create_modal_", "");
const otherInput = i.fields.getTextInputValue("other_user") || "";
const details = i.fields.getTextInputValue("details") || "";
const value = i.fields.getTextInputValue("value") || "";

let otherId = "";
const mention = otherInput.match(/<@!?(\d+)>/);
const cleanId = mention ? mention[1] : String(otherInput).replace(/[^\d]/g, "");

if (cleanId) {
const other = await i.guild.members.fetch(cleanId).catch(() => null);
if (!other) {
return i.reply({
content: "❌ Could not find that other trader.",
flags: MessageFlags.Ephemeral,
});
}
otherId = other.id;
}

const channel = await createTicketChannel(
i.guild,
i.user.id,
otherId,
tradeType,
details,
"",
value
);

return i.reply({
content: `✅ Middleman ticket created: ${channel}`,
flags: MessageFlags.Ephemeral,
});
}

if (i.isStringSelectMenu() && i.customId === "revamp_group_menu") {
if (!canUseVisibleBotOwnerTools(i.member)) {
return i.reply({ content: "❌ Bot owner/admin only.", flags: MessageFlags.Ephemeral });
}

return i.update({
embeds: [
buildEmbed(i.guildId, "setup", {
title: "Revamp Editor",
description: "Select the exact section you want to edit.",
}),
],
components: buildSectionMenuRows(i.values[0]),
});
}

if (i.isStringSelectMenu() && i.customId === "revamp_section_menu") {
if (!canUseVisibleBotOwnerTools(i.member)) {
return i.reply({ content: "❌ Bot owner/admin only.", flags: MessageFlags.Ephemeral });
}

const section = i.values[0];
if (section === "buttons" || section === "dropdown") {
return i.reply({
content: `Use \`${PREFIX}revamp ${section}\` in chat for that editor.`,
flags: MessageFlags.Ephemeral,
});
}

const modal = buildRevampModal(section);
if (!modal) {
return i.reply({ content: "❌ Could not open editor.", flags: MessageFlags.Ephemeral });
}

return i.showModal(modal);
}

if (i.isModalSubmit() && i.customId.startsWith("revamp_modal_")) {
if (!canUseVisibleBotOwnerTools(i.member)) {
return i.reply({ content: "❌ Bot owner/admin only.", flags: MessageFlags.Ephemeral });
}

const section = i.customId.replace("revamp_modal_", "");
const meta = getRevampMeta(section);
if (!meta) {
return i.reply({ content: "❌ Unknown section.", flags: MessageFlags.Ephemeral });
}

const patch = {};
for (const field of meta.fields) {
patch[field] = i.fields.getTextInputValue(field) || "";
}

updateConfig(i.guildId, section, patch);

if (section === "branding") {
const current = getConfigExtra(i.guildId, "branding", {});
updateConfigExtra(i.guildId, "branding", {
...current,
botName: patch.title ?? current.botName,
botBio: patch.description ?? current.botBio,
botBanner: patch.image ?? current.botBanner,
botPfp: patch.thumbnail ?? current.botPfp,
color: patch.color ?? current.color,
});
await applyGuildBranding(i.guild).catch(() => {});
}

return i.reply({ content: "✅ Updated.", flags: MessageFlags.Ephemeral });
}

if (i.isButton() && i.customId === "claim") {
const ticket = getTicketRecord(i.channel.id);
if (!ticket) {
return i.reply({ content: "❌ This is not a ticket.", flags: MessageFlags.Ephemeral });
}

if (!canUseTicketStaffRole(i.member, ticket.ticket_type)) {
return i.reply({
content: "❌ Only the configured ticket staff role can claim this.",
flags: MessageFlags.Ephemeral,
});
}

const out = await claimTicket(i.channel, i.guild, i.user.id);
await refreshSummaryIfExists(i.channel);
return i.reply({
content: out.ok ? `✅ ${out.msg}` : `❌ ${out.msg}`,
flags: MessageFlags.Ephemeral,
});
}

if (i.isButton() && i.customId === "unclaim") {
const ticket = getTicketRecord(i.channel.id);
if (!ticket) {
return i.reply({ content: "❌ This is not a ticket.", flags: MessageFlags.Ephemeral });
}

if (!canManageTicketAsStaff(i.member, ticket)) {
return i.reply({
content: "❌ Only the claimed ticket staff can use this.",
flags: MessageFlags.Ephemeral,
});
}

const out = await unclaimTicket(i.channel, i.guild);
await refreshSummaryIfExists(i.channel);
return i.reply({
content: out.ok ? `✅ ${out.msg}` : `❌ ${out.msg}`,
flags: MessageFlags.Ephemeral,
});
}

if (i.isButton() && i.customId === "add_user") {
const ticket = getTicketRecord(i.channel.id);
if (!ticket) {
return i.reply({ content: "❌ This is not a ticket.", flags: MessageFlags.Ephemeral });
}

if (!canManageTicketAsStaff(i.member, ticket)) {
return i.reply({
content: "❌ Only the claimed ticket staff can use this.",
flags: MessageFlags.Ephemeral,
});
}

return i.reply({
content: "Select a user to add:",
components: [
new ActionRowBuilder().addComponents(
new UserSelectMenuBuilder()
.setCustomId("ticket_add_user_select")
.setPlaceholder("Choose a user")
.setMinValues(1)
.setMaxValues(1)
),
],
flags: MessageFlags.Ephemeral,
});
}

if (i.isButton() && i.customId === "transfer") {
const ticket = getTicketRecord(i.channel.id);
if (!ticket) {
return i.reply({ content: "❌ This is not a ticket.", flags: MessageFlags.Ephemeral });
}

if (!canManageTicketAsStaff(i.member, ticket)) {
return i.reply({
content: "❌ Only the claimed ticket staff can use this.",
flags: MessageFlags.Ephemeral,
});
}

return i.reply({
content: "Select a user to transfer to:",
components: [
new ActionRowBuilder().addComponents(
new UserSelectMenuBuilder()
.setCustomId("ticket_transfer_select")
.setPlaceholder("Choose a user")
.setMinValues(1)
.setMaxValues(1)
),
],
flags: MessageFlags.Ephemeral,
});
}

if (i.isButton() && i.customId === "close_ticket") {
const ticket = getTicketRecord(i.channel.id);
if (!ticket) {
return i.reply({ content: "❌ This is not a ticket.", flags: MessageFlags.Ephemeral });
}

if (!canManageTicketAsStaff(i.member, ticket)) {
return i.reply({
content: "❌ Only the claimed ticket staff can use this.",
flags: MessageFlags.Ephemeral,
});
}

await i.reply({ content: "✅ Closing ticket...", flags: MessageFlags.Ephemeral });
await createTranscriptAndClose(i.channel, i.guild);
return;
}

if (i.isUserSelectMenu() && i.customId === "ticket_add_user_select") {
const ticket = getTicketRecord(i.channel.id);
if (!ticket) {
return i.reply({ content: "❌ This is not a ticket.", flags: MessageFlags.Ephemeral });
}

if (!canManageTicketAsStaff(i.member, ticket)) {
return i.reply({
content: "❌ Only the claimed ticket staff can use this.",
flags: MessageFlags.Ephemeral,
});
}

const out = await addUserToTicket(i.channel, i.guild, i.values[0]);
await refreshSummaryIfExists(i.channel);
return i.reply({
content: out.ok ? `✅ ${out.msg}` : `❌ ${out.msg}`,
flags: MessageFlags.Ephemeral,
});
}

if (i.isUserSelectMenu() && i.customId === "ticket_transfer_select") {
const ticket = getTicketRecord(i.channel.id);
if (!ticket) {
return i.reply({ content: "❌ This is not a ticket.", flags: MessageFlags.Ephemeral });
}

if (!canManageTicketAsStaff(i.member, ticket)) {
return i.reply({
content: "❌ Only the claimed ticket staff can use this.",
flags: MessageFlags.Ephemeral,
});
}

const out = await transferMM(i.channel, i.guild, i.values[0]);
await refreshSummaryIfExists(i.channel);
return i.reply({
content: out.ok ? `✅ ${out.msg}` : `❌ ${out.msg}`,
flags: MessageFlags.Ephemeral,
});
}

// fixed: MM fee buttons work outside tickets for MM command role only
if (i.isButton() && (i.customId === "fee_5050" || i.customId === "fee_100")) {
const fee = i.customId === "fee_5050" ? "50/50" : "100%";
const ticket = getTicketRecord(i.channel.id);

if (!canUseMMCommandRoleOnly(i.member)) {
return i.reply({
content: "❌ Only the configured middleman command role can use this.",
flags: MessageFlags.Ephemeral,
});
}

if (!ticket) {
return i.reply({
content: `✅ Fee option selected: **${fee}**. This was used outside a ticket, so nothing was saved.`,
flags: MessageFlags.Ephemeral,
});
}

if (!claimedMMGuard(i.member, ticket)) {
return i.reply({
content: "❌ Only the claimed middleman can use this inside a ticket.",
flags: MessageFlags.Ephemeral,
});
}

await setFee(i.channel, fee);
await refreshSummaryIfExists(i.channel);
await sendLog(i.guild, `Fee set to ${fee} in ${i.channel} by <@${i.user.id}>`);

return i.reply({
content: `✅ Fee set to ${fee}.`,
flags: MessageFlags.Ephemeral,
});
}

// fixed: confirm buttons can exist outside tickets, MM role only there
if (i.isButton() && (i.customId === "confirm_yes" || i.customId === "confirm_no")) {
const accepted = i.customId === "confirm_yes";
const ticket = getTicketRecord(i.channel.id);

if (!ticket) {
if (!canUseMMCommandRoleOnly(i.member)) {
return i.reply({
content: "❌ Only the configured middleman command role can use this outside a ticket.",
flags: MessageFlags.Ephemeral,
});
}

return i.reply({
content: accepted
? "✅ Confirm accepted. This was used outside a ticket, so nothing was saved."
: "❌ Confirm declined. This was used outside a ticket, so nothing was saved.",
flags: MessageFlags.Ephemeral,
});
}

const out = await confirmTrade(i.channel, i.guild, i.user.id, accepted);
await refreshSummaryIfExists(i.channel);
return i.reply({
content: out.ok ? `✅ ${out.msg}` : `❌ ${out.msg}`,
flags: MessageFlags.Ephemeral,
});
}

// fixed: mercy inside tickets grants client role
if (i.isButton() && (i.customId === "mercy_accept" || i.customId === "mercy_decline")) {
const ticket = getTicketRecord(i.channel.id);

if (!ticket) {
if (!canUseMMCommandRoleOnly(i.member)) {
return i.reply({
content: "❌ Only the configured middleman command role can use this outside a ticket.",
flags: MessageFlags.Ephemeral,
});
}

return i.reply({
content:
i.customId === "mercy_accept"
? "✅ Mercy accepted. This was used outside a ticket, so no role was assigned."
: "❌ Mercy declined. This was used outside a ticket, so nothing was saved.",
flags: MessageFlags.Ephemeral,
});
}

const traderIds = [ticket.creator_id, ticket.added_user_id].filter(Boolean);
const isTrader = traderIds.includes(i.user.id);
const isClaimedMM = claimedMMGuard(i.member, ticket);

if (!isTrader && !isClaimedMM) {
return i.reply({
content: "❌ Only ticket traders or the claimed middleman can use this.",
flags: MessageFlags.Ephemeral,
});
}

if (i.customId === "mercy_accept") {
db.prepare(`UPDATE tickets SET mercy_declines=0 WHERE channel_id=?`).run(i.channel.id);

let roleResult = null;

if (isTrader) {
roleResult = await grantMercyClientRole(i.guild, [i.user.id]);
} else if (isClaimedMM) {
roleResult = await grantMercyClientRole(i.guild, traderIds);
}

await sendLog(
i.guild,
`<@${i.user.id}> accepted mercy in ${i.channel}` +
(roleResult?.ok
? ` and granted ${roleResult.role} to ${roleResult.added.map((id) => `<@${id}>`).join(", ")}`
: roleResult?.msg
? ` but role grant failed: ${roleResult.msg}`
: "")
);

return i.reply({
content: roleResult?.ok
? `✅ Mercy accepted. Client role granted to ${roleResult.added.map((id) => `<@${id}>`).join(", ")}.`
: `✅ Mercy accepted.${roleResult?.msg ? ` ${roleResult.msg}` : ""}`,
flags: MessageFlags.Ephemeral,
});
}

const current = getTicketRecord(i.channel.id);
const nextDeclines = Number(current?.mercy_declines || 0) + 1;
db.prepare(`UPDATE tickets SET mercy_declines=? WHERE channel_id=?`).run(nextDeclines, i.channel.id);
await sendLog(i.guild, `<@${i.user.id}> declined mercy in ${i.channel} (${nextDeclines}/2)`);

return i.reply({
content: `❌ Mercy declined (${nextDeclines}/2).`,
flags: MessageFlags.Ephemeral,
});
}
} catch (err) {
console.error(err);
if (i.deferred || i.replied) {
await i.followUp({
content: `❌ ${err.message || "Interaction failed."}`,
flags: MessageFlags.Ephemeral,
}).catch(() => {});
} else {
await i.reply({
content: `❌ ${err.message || "Interaction failed."}`,
flags: MessageFlags.Ephemeral,
}).catch(() => {});
}
}
});

// ------------------------------------------------------
// MESSAGE COMMANDS
// ------------------------------------------------------
client.on("messageCreate", async (message) => {
try {
if (!message.guild) return;
if (!message.author.bot) {
// continue
} else {
return;
}
if (!message.content.toLowerCase().startsWith(PREFIX.toLowerCase())) return;

ensureGuildConfigDefaults(message.guild.id);

const { command, args, rest } = parseCommand(message.content);
const lower = command.toLowerCase();

if (["help", "cmds", "commands"].includes(lower)) {
return message.channel.send({ embeds: [buildHelpEmbed(message.guild)] });
}

if (lower === "admins") {
return message.channel.send({ embeds: [buildAdminsEmbed(message.guild)] });
}

if (lower === "setbotowner") {
if (!isGlobalOwnerUser(message.author.id)) {
return;
}

const user = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!user) return message.reply(`Usage: ${PREFIX}setbotowner @user`);

const out = setGuildBotOwnerOnce(message.guild.id, user.id);
if (!out.ok) return message.reply(`❌ ${out.msg}`);

await sendLog(message.guild, `Bot owner set to <@${user.id}> by global owner.`);
return message.reply(`✅ Server bot owner set to <@${user.id}>.`);
}

if (["setadmin", "addadmin"].includes(lower)) {
if (!canManageBotAdmins(message.member)) {
return message.reply("❌ Only the server bot owner can do that.");
}

const user = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!user) return message.reply(`Usage: ${PREFIX}setadmin @user`);

const out = addGuildBotAdmin(message.guild.id, user.id);
if (!out.ok) return message.reply(`❌ ${out.msg}`);

await sendLog(message.guild, `Bot admin added: <@${user.id}> by <@${message.author.id}>`);
return message.reply(`✅ <@${user.id}> can now edit the bot.`);
}

if (["removeadmin", "deladmin"].includes(lower)) {
if (!canManageBotAdmins(message.member)) {
return message.reply("❌ Only the server bot owner can do that.");
}

const user = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!user) return message.reply(`Usage: ${PREFIX}removeadmin @user`);

const out = removeGuildBotAdmin(message.guild.id, user.id);
if (!out.ok) return message.reply(`❌ ${out.msg}`);

await sendLog(message.guild, `Bot admin removed: <@${user.id}> by <@${message.author.id}>`);
return message.reply(`✅ Removed <@${user.id}> from bot admins.`);
}

if (lower === "setup") {
if (!canOpenBotPanels(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "setup", {
title: "Setup Panel",
description: "Choose what to configure for this server.",
}),
],
components: setupRows(),
});
}

if (lower === "welcomeset") {
if (!canOpenBotPanels(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

return message.reply({
content: "Select welcome channel",
components: [
new ActionRowBuilder().addComponents(
new ChannelSelectMenuBuilder()
.setCustomId("setup_set_welcome")
.setPlaceholder("Choose welcome channel")
.setChannelTypes([ChannelType.GuildText])
),
],
});
}

if (["welcomeguide", "welcomesetguide"].includes(lower)) {
if (!canOpenBotPanels(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}
return message.channel.send({ embeds: [buildWelcomeGuideEmbed(message.guild.id)] });
}

if (lower === "supportguide") {
if (!canOpenBotPanels(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}
return message.channel.send({ embeds: [buildSupportGuideEmbed(message.guild.id)] });
}

if (["mm", "mmpanel", "postmm"].includes(lower)) {
if (!canOpenBotPanels(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

const settings = getSettings(message.guild.id);
const targetChannel = settings.request_channel
? await message.guild.channels.fetch(settings.request_channel).catch(() => message.channel)
: message.channel;

return targetChannel.send({
embeds: [
buildEmbed(message.guild.id, "mmpanel", {
title: getConfig(message.guild.id, "mmpanel")?.title || "Middleman Request Panel",
description:
getConfig(message.guild.id, "mmpanel")?.description ||
"Click the button below to open a middleman ticket.",
}),
],
components: buildMMPanelRows(message.guild.id),
});
}

if (["support", "supportpanel", "postsupport"].includes(lower)) {
if (!canOpenBotPanels(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "support", {
title: getConfig(message.guild.id, "support")?.title || "Support Panel",
description: getConfig(message.guild.id, "support")?.description || "Make ticket for help.",
}),
],
components: buildSupportPanelRows(message.guild.id),
});
}

if (["revamp", "config"].includes(lower)) {
if (!canUseVisibleBotOwnerTools(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

if (args[0]) {
return runRevampWizard(message, args[0]);
}

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "setup", {
title: "Revamp Editor",
description: "Select what you want to edit.",
}),
],
components: buildGroupMenuRows(),
});
}

if (lower === "setbotstats") {
if (!canUseVisibleBotOwnerTools(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

const status = normalizeStatusInput(args[0]);
if (!status) {
return message.reply(`Usage: ${PREFIX}setbotstats <online|idle|dnd|invisible>`);
}

await setGlobalBotStatus(status);
return message.reply(`✅ Bot status set to **${status}**.`);
}

if (["say", "talk"].includes(lower)) {
if (!canUseVisibleBotOwnerTools(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

if (!rest) return message.reply(`Usage: ${PREFIX}${lower} <text>`);
await message.delete().catch(() => {});
return message.channel.send({ content: rest });
}

if (lower === "dm") {
if (!canUseVisibleBotOwnerTools(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

const target = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!target) return message.reply(`Usage: ${PREFIX}dm @user <message>`);

const body = rest.replace(/^<@!?\d+>\s*/, "").trim();
if (!body) return message.reply(`Usage: ${PREFIX}dm @user <message>`);

await sendPlainDm(target, body);
return message.reply(`✅ Sent a DM to <@${target.id}>.`);
}

if (["mmfee", "confirm", "mercy", "mminfo", "mminfo2"].includes(lower)) {
if (!canUseMMCommandRoleOnly(message.member)) {
return message.reply("❌ Middleman command role only.");
}
}

// fixed: works outside tickets too
if (lower === "mmfee") {
const ticket = getTicketRecord(message.channel.id);

if (!ticket) {
return message.channel.send({
embeds: [buildGenericMMFeeEmbed(message.guild.id)],
components: feeButtons(message.guild.id),
});
}

if (!claimedMMGuard(message.member, ticket)) {
return message.reply("❌ Only the claimed middleman can use this inside a ticket.");
}

return message.channel.send({
embeds: [buildEmbed(message.guild.id, "mmfee")],
components: feeButtons(message.guild.id),
});
}

// fixed: works outside tickets too
if (lower === "confirm") {
const ticket = getTicketRecord(message.channel.id);

if (!ticket) {
return message.channel.send({
embeds: [buildGenericConfirmEmbed(message.guild.id)],
components: confirmButtons(message.guild.id),
});
}

if (!claimedMMGuard(message.member, ticket)) {
return message.reply("❌ Only the claimed middleman can use this inside a ticket.");
}

return message.channel.send({
embeds: [buildEmbed(message.guild.id, "confirm")],
components: confirmButtons(message.guild.id),
});
}

// fixed: works outside tickets too
if (lower === "mercy") {
const ticket = getTicketRecord(message.channel.id);

if (!ticket) {
return message.channel.send({
embeds: [buildGenericMercyEmbed(message.guild.id)],
components: buildMercyButtons(message.guild.id),
});
}

if (!claimedMMGuard(message.member, ticket)) {
return message.reply("❌ Only the claimed middleman can use this inside a ticket.");
}

return message.channel.send({
embeds: [buildEmbed(message.guild.id, "mercy")],
components: buildMercyButtons(message.guild.id),
});
}

// fixed: works outside tickets too
if (lower === "mminfo") {
const ticket = getTicketRecord(message.channel.id);

if (!ticket) {
return message.channel.send({
embeds: [buildGenericMMInfoEmbed(message.guild.id)],
});
}

if (!claimedMMGuard(message.member, ticket)) {
return message.reply("❌ Only the claimed middleman can use this inside a ticket.");
}

const embed = await buildTicketInfoEmbed(message.channel);
if (!embed) return message.reply("❌ No ticket info found.");
return message.channel.send({ embeds: [embed] });
}

// fixed: works outside tickets too
if (lower === "mminfo2") {
const ticket = getTicketRecord(message.channel.id);

if (!ticket) {
const embed = await buildMMInfoGuideEmbed(message.guild.id);
return message.channel.send({ embeds: [embed] });
}

if (!claimedMMGuard(message.member, ticket)) {
return message.reply("❌ Only the claimed middleman can use this inside a ticket.");
}

const embed = await buildMMInfoGuideEmbed(message.guild.id);
return message.channel.send({ embeds: [embed] });
}

if (lower === "ticket") {
const targetUser = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
let details = rest;

if (targetUser) {
details = rest.replace(/^<@!?\d+>\s*/, "").trim();
}

const channel = await createTicketChannel(
message.guild,
message.author.id,
targetUser?.id || "",
"manual",
details || "Manual ticket",
"",
""
);

return message.reply(`✅ Ticket created: ${channel}`);
}

if (lower === "claim") {
const ticket = getTicketRecord(message.channel.id);
if (!ticket) return message.reply("❌ Use this inside a ticket.");
if (!canUseTicketStaffRole(message.member, ticket.ticket_type)) {
return message.reply("❌ Only the configured ticket staff role can claim this.");
}

const out = await claimTicket(message.channel, message.guild, message.author.id);
await refreshSummaryIfExists(message.channel);
return message.reply(out.ok ? `✅ ${out.msg}` : `❌ ${out.msg}`);
}

if (lower === "unclaim") {
const ticket = getTicketRecord(message.channel.id);
if (!ticket) return message.reply("❌ Use this inside a ticket.");
if (!canManageTicketAsStaff(message.member, ticket)) {
return message.reply("❌ Only the claimed ticket staff can use this.");
}

const out = await unclaimTicket(message.channel, message.guild);
await refreshSummaryIfExists(message.channel);
return message.reply(out.ok ? `✅ ${out.msg}` : `❌ ${out.msg}`);
}

if (lower === "add") {
const ticket = getTicketRecord(message.channel.id);
if (!ticket) return message.reply("❌ Use this inside a ticket.");
if (!canManageTicketAsStaff(message.member, ticket)) {
return message.reply("❌ Only the claimed ticket staff can use this.");
}

const user = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!user) return message.reply(`Usage: ${PREFIX}add @user`);

const out = await addUserToTicket(message.channel, message.guild, user.id);
await refreshSummaryIfExists(message.channel);
return message.reply(out.ok ? `✅ ${out.msg}` : `❌ ${out.msg}`);
}

if (lower === "transfer") {
const ticket = getTicketRecord(message.channel.id);
if (!ticket) return message.reply("❌ Use this inside a ticket.");
if (!canManageTicketAsStaff(message.member, ticket)) {
return message.reply("❌ Only the claimed ticket staff can use this.");
}

const user = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!user) return message.reply(`Usage: ${PREFIX}transfer @user`);

const out = await transferMM(message.channel, message.guild, user.id);
await refreshSummaryIfExists(message.channel);
return message.reply(out.ok ? `✅ ${out.msg}` : `❌ ${out.msg}`);
}

if (lower === "summary") {
const ticket = getTicketRecord(message.channel.id);
if (!ticket) return message.reply("❌ Use this inside a ticket.");
if (!claimedMMGuard(message.member, ticket)) {
return message.reply("❌ Only the claimed middleman can use this.");
}

const msg = await ensureSummaryMessage(message.channel);
if (!msg) return message.reply("❌ No trade summary found.");
return message.reply("✅ Summary created or updated.");
}

if (lower === "close") {
const ticket = getTicketRecord(message.channel.id);
if (!ticket) return message.reply("❌ Use this inside a ticket.");
if (!canManageTicketAsStaff(message.member, ticket)) {
return message.reply("❌ Only the claimed ticket staff can use this.");
}

await message.reply("✅ Closing ticket...");
await createTranscriptAndClose(message.channel, message.guild);
return;
}

if (lower === "vouch") {
const target = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!target) return message.reply(`Usage: ${PREFIX}vouch @user`);
if (target.id === message.author.id) return message.reply("❌ You cannot vouch yourself.");

const total = addVouch(message.guild.id, target.id);
await sendLog(message.guild, `<@${message.author.id}> vouched for <@${target.id}>`);
return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "vouch", {
title: "Vouch Added",
description: `<@${message.author.id}> vouched for <@${target.id}>.\n\nTotal vouches: **${total}**`,
}),
],
});
}

if (["setvouches", "setviuches"].includes(lower)) {
if (!canUseVisibleBotOwnerTools(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

const target = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
const amount = parseInt(args[1], 10);
if (!target || Number.isNaN(amount)) {
return message.reply(`Usage: ${PREFIX}setvouches @user <amount>`);
}

const total = setVouches(message.guild.id, target.id, amount);
await sendLog(message.guild, `Set vouches for <@${target.id}> to ${total} by <@${message.author.id}>`);
return message.reply(`✅ Set <@${target.id}> to **${total}** vouches.`);
}

if (lower === "review") {
const target = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!target) return message.reply(`Usage: ${PREFIX}review @user <text>`);
if (target.id === message.author.id) return message.reply("❌ You cannot review yourself.");

const body = rest.replace(/^<@!?\d+>\s*/, "").trim();
if (!body) return message.reply(`Usage: ${PREFIX}review @user <text>`);

const image = message.attachments.first()?.url || "";
addReview(message.guild.id, target.id, message.author.id, body, image);

await sendLog(message.guild, `<@${message.author.id}> reviewed <@${target.id}>`);
return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "review", {
title: "Review Added",
description: `Reviewer: <@${message.author.id}>\nUser: <@${target.id}>\n\n${clipText(body, 1500)}`,
image,
}),
],
});
}

if (lower === "leaderboard") {
const top = getTopVouches(message.guild.id, 10);
const desc = top.length
? top.map((row, idx) => `**${idx + 1}.** <@${row.user_id}> — **${row.amount}**`).join("\n")
: "No vouches yet.";

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "leaderboard", {
title: "Top Vouches",
description: desc,
}),
],
});
}

if (lower === "vouches") {
const target = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]) || message.author;
const total = getVouches(message.guild.id, target.id);

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "profile", {
title: `${target.username} Vouches`,
description: `Vouches: **${total}**\nRank: **${getRank(total)}**`,
thumbnail: target.displayAvatarURL({ size: 1024 }),
}),
],
});
}

if (lower === "profile") {
const target = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]) || message.author;
const embed = await buildProfileEmbed(message.guild, target.id);
return message.channel.send({ embeds: [embed] });
}

if (["w", "whois"].includes(lower)) {
const target = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]) || message.author;
const embed = await buildWhoEmbed(message.guild, target.id);
return message.channel.send({ embeds: [embed] });
}

if (lower === "roleadd") {
if (!canUseAdminOnlyRoleCommand(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

const member = firstMentionedMember(message) || await resolveMemberFromArg(message, args[0]);
const role = firstMentionedRole(message) || message.guild.roles.cache.get(String(args[1] || "").replace(/[^\d]/g, ""));
if (!member || !role) return message.reply(`Usage: ${PREFIX}roleadd @user @role`);

if (role.position >= message.guild.members.me.roles.highest.position) {
return message.reply("❌ Bot cannot manage that role.");
}

await member.roles.add(role).catch(() => {
throw new Error("Failed to add role.");
});

await sendLog(message.guild, `Added ${role} to <@${member.id}> by <@${message.author.id}>`);
return message.reply(`✅ Added ${role} to <@${member.id}>.`);
}

if (lower === "roleremove") {
if (!canUseAdminOnlyRoleCommand(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

const member = firstMentionedMember(message) || await resolveMemberFromArg(message, args[0]);
const role = firstMentionedRole(message) || message.guild.roles.cache.get(String(args[1] || "").replace(/[^\d]/g, ""));
if (!member || !role) return message.reply(`Usage: ${PREFIX}roleremove @user @role`);

if (role.position >= message.guild.members.me.roles.highest.position) {
return message.reply("❌ Bot cannot manage that role.");
}

await member.roles.remove(role).catch(() => {
throw new Error("Failed to remove role.");
});

await sendLog(message.guild, `Removed ${role} from <@${member.id}> by <@${message.author.id}>`);
return message.reply(`✅ Removed ${role} from <@${member.id}>.`);
}

if (lower === "trip") {
if (!canUseTripCommand(message.member)) {
return message.reply("❌ You cannot use this.");
}

const member = firstMentionedMember(message) || await resolveMemberFromArg(message, args[0]);
if (!member) return message.reply(`Usage: ${PREFIX}trip @user <time>`);

const check = canRoleStripTarget(message.member, member);
if (!check.ok) return message.reply(`❌ ${check.msg}`);

const durationRaw = args[1] || "10m";
const durationMs = ms(durationRaw);
if (!durationMs) return message.reply(`Usage: ${PREFIX}trip @user <time>`);

const currentRoles = member.roles.cache
.filter((r) => r.id !== message.guild.id)
.map((r) => r.id);

const removable = getManageableRoleIds(member, filterProtectedRoles(member, currentRoles));
saveRoles(message.guild.id, member.id, removable, "trip", Date.now() + durationMs, message.author.id);

if (removable.length) {
await member.roles.remove(removable).catch(() => {});
}

await sendLog(
message.guild,
`Trip: removed roles from <@${member.id}> until ${discordTimestamp(Date.now() + durationMs)} by <@${message.author.id}>`
);

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "profile", {
title: "Temporary Role Removal",
description: `<@${member.id}> had removable roles stripped until ${discordTimestamp(Date.now() + durationMs)}.`,
}),
],
});
}

if (lower === "canceltrip") {
if (!canUseTripCommand(message.member)) {
return message.reply("❌ You cannot use this.");
}

const user = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!user) return message.reply(`Usage: ${PREFIX}canceltrip @user`);

const out = await restoreTripRoles(message.guild, user.id);
if (!out.ok) return message.reply(`❌ ${out.msg}`);

await sendLog(message.guild, `Trip cancelled for <@${user.id}> by <@${message.author.id}>`);
return message.reply(`✅ Restored trip roles for <@${user.id}>.`);
}

if (lower === "triplist") {
const rows = listActiveTrips(message.guild.id);
const desc = rows.length
? rows.map((row) => `• <@${row.user_id}> — until ${discordTimestamp(row.until_ts)}`).join("\n")
: "No active trips.";

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "profile", {
title: "Active Trips",
description: desc,
}),
],
});
}

if (lower === "demote") {
if (!canUseAdminOnlyRoleCommand(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

const member = firstMentionedMember(message) || await resolveMemberFromArg(message, args[0]);
if (!member) return message.reply(`Usage: ${PREFIX}demote @user`);

const check = canRoleStripTarget(message.member, member);
if (!check.ok) return message.reply(`❌ ${check.msg}`);

const currentRoles = member.roles.cache
.filter((r) => r.id !== message.guild.id)
.map((r) => r.id);

const removable = getManageableRoleIds(member, filterProtectedRoles(member, currentRoles));
saveRoles(message.guild.id, member.id, removable, "demote", 0, message.author.id);

if (removable.length) {
await member.roles.remove(removable).catch(() => {});
}

await sendLog(message.guild, `Demoted <@${member.id}> by <@${message.author.id}>`);
return message.reply(`✅ Removed removable roles from <@${member.id}> and kept protected roles.`);
}

if (lower === "undemote") {
if (!canUseAdminOnlyRoleCommand(message.member)) {
return message.reply("❌ Bot owner/admin only.");
}

const user = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]);
if (!user) return message.reply(`Usage: ${PREFIX}undemote @user`);

const out = await restoreSavedRoles(message.guild, user.id, "demote");
if (!out.ok) return message.reply(`❌ ${out.msg}`);

await sendLog(message.guild, `Undemoted <@${user.id}> by <@${message.author.id}>`);
return message.reply(`✅ Restored saved demote roles for <@${user.id}>.`);
}

if (lower === "bye") {
if (!canUseBanLikeCommand(message.member)) {
return message.reply("❌ Missing permission.");
}

const member = firstMentionedMember(message) || await resolveMemberFromArg(message, args[0]);
if (!member) return message.reply(`Usage: ${PREFIX}bye @user [reason]`);

const check = canModerateTarget(message.member, member, "ban");
if (!check.ok) return message.reply(`❌ ${check.msg}`);

const reason = rest.replace(/^<@!?\d+>\s*/, "").trim() || `Banned by ${message.author.tag}`;
await doBan(member, reason);

await sendLog(message.guild, `Banned <@${member.id}> by <@${message.author.id}> — ${reason}`);
return message.reply(`✅ Banned <@${member.id}>.`);
}

if (lower === "unbye") {
if (!canUseBanLikeCommand(message.member)) {
return message.reply("❌ Missing permission.");
}

const raw = args[0] || "";
const id = String(raw).replace(/[^\d]/g, "");
if (!id) return message.reply(`Usage: ${PREFIX}unbye <userId>`);

await doUnban(message.guild, id, `Unbanned by ${message.author.tag}`).catch(() => {
throw new Error("Failed to unban that user.");
});

await sendLog(message.guild, `Unbanned ${id} by <@${message.author.id}>`);
return message.reply(`✅ Unbanned **${id}**.`);
}

if (lower === "stfu") {
if (!canUseTimeoutLikeCommand(message.member)) {
return message.reply("❌ Missing permission.");
}

const member = firstMentionedMember(message) || await resolveMemberFromArg(message, args[0]);
if (!member) return message.reply(`Usage: ${PREFIX}stfu @user [time] [reason]`);

const check = canModerateTarget(message.member, member, "timeout");
if (!check.ok) return message.reply(`❌ ${check.msg}`);

const parsed = parseTimeoutParts(args.slice(1));
const reason = parsed.reason || `Timed out by ${message.author.tag}`;

await doTimeout(member, parsed.durationMs, reason);

await sendLog(message.guild, `Timed out <@${member.id}> for ${ms(parsed.durationMs)} by <@${message.author.id}>`);
return message.reply(`✅ Timed out <@${member.id}> for **${ms(parsed.durationMs)}**.`);
}

if (lower === "unstfu") {
if (!canUseTimeoutLikeCommand(message.member)) {
return message.reply("❌ Missing permission.");
}

const member = firstMentionedMember(message) || await resolveMemberFromArg(message, args[0]);
if (!member) return message.reply(`Usage: ${PREFIX}unstfu @user`);

const check = canModerateTarget(message.member, member, "timeout");
if (!check.ok) return message.reply(`❌ ${check.msg}`);

await clearTimeoutFor(member, `Timeout removed by ${message.author.tag}`);

await sendLog(message.guild, `Removed timeout from <@${member.id}> by <@${message.author.id}>`);
return message.reply(`✅ Removed timeout from <@${member.id}>.`);
}

if (lower === "zap") {
if (!canUseKickLikeCommand(message.member)) {
return message.reply("❌ Missing permission.");
}

const member = firstMentionedMember(message) || await resolveMemberFromArg(message, args[0]);
if (!member) return message.reply(`Usage: ${PREFIX}zap @user [reason]`);

const check = canModerateTarget(message.member, member, "kick");
if (!check.ok) return message.reply(`❌ ${check.msg}`);

const reason = rest.replace(/^<@!?\d+>\s*/, "").trim() || `Kicked by ${message.author.tag}`;
await doKick(member, reason);

await sendLog(message.guild, `Kicked <@${member.id}> by <@${message.author.id}> — ${reason}`);
return message.reply(`✅ Kicked <@${member.id}>.`);
}

if (lower === "avatar") {
const target = firstMentionedUser(message) || await resolveUserFromArg(message, args[0]) || message.author;
return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "avatar", {
title: `${target.username}'s Avatar`,
description: target.displayAvatarURL({ size: 1024 }),
image: target.displayAvatarURL({ size: 1024 }),
thumbnail: "",
}),
],
});
}

if (lower === "serverinfo") {
const owner = await message.guild.fetchOwner().catch(() => null);

const embed = buildEmbed(message.guild.id, "serverinfo", {
title: `${message.guild.name} Server Info`,
description: [
`Owner: ${owner ? `<@${owner.id}>` : "Unknown"}`,
`Members: **${message.guild.memberCount}**`,
`Created: ${discordTimestamp(message.guild.createdTimestamp)}`,
`Channels: **${message.guild.channels.cache.size}**`,
`Roles: **${message.guild.roles.cache.size}**`,
`Boosts: **${message.guild.premiumSubscriptionCount || 0}**`,
].join("\n"),
});

if (message.guild.iconURL()) embed.setThumbnail(message.guild.iconURL({ size: 1024 }));
return message.channel.send({ embeds: [embed] });
}

if (lower === "lookup") {
const username = rest.trim();
if (!username) return message.reply(`Usage: ${PREFIX}lookup <roblox username>`);

const user = await lookupRobloxUser(username);
if (!user) return message.reply("❌ Roblox user not found.");

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "lookup", {
title: user.displayName || user.name,
description: `Username: **${user.name}**\nID: **${user.id}**\nProfile: ${user.profileUrl}`,
image: user.avatarUrl,
}),
],
});
}

if (lower === "btc") {
const price = await getCoinPrice("btc");
if (!price) return message.reply("❌ Could not fetch Bitcoin price.");

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "stats", {
title: "Bitcoin Price",
description: `BTC: **$${Number(price).toLocaleString()} USD**`,
}),
],
});
}

if (lower === "ltc") {
const price = await getCoinPrice("ltc");
if (!price) return message.reply("❌ Could not fetch Litecoin price.");

return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "stats", {
title: "Litecoin Price",
description: `LTC: **$${Number(price).toLocaleString()} USD**`,
}),
],
});
}

if (lower === "stats") {
const uptime = ms(client.uptime || 0, { long: true });
return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "stats", {
title: "Bot Stats",
description: [
`Ping: **${client.ws.ping}ms**`,
`Servers: **${client.guilds.cache.size}**`,
`Users Cached: **${client.users.cache.size}**`,
`Uptime: **${uptime}**`,
`Status: **${getGlobalBotStatus()}**`,
].join("\n"),
}),
],
});
}

if (lower === "ask") {
if (!rest) return message.reply(`Usage: ${PREFIX}ask <text>`);
return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "ask", {
title: "Question",
description: rest,
}),
],
});
}

if (lower === "tos") {
if (!rest) return message.reply(`Usage: ${PREFIX}tos <text>`);
return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "tos", {
title: getConfig(message.guild.id, "tos")?.title || "Terms of Service",
description: rest,
}),
],
});
}

if (lower === "faq") {
if (!rest) return message.reply(`Usage: ${PREFIX}faq <text>`);
return message.channel.send({
embeds: [
buildEmbed(message.guild.id, "faq", {
title: getConfig(message.guild.id, "faq")?.title || "FAQ",
description: rest,
}),
],
});
}
} catch (err) {
console.error(err);
return message.reply(`❌ ${err.message || "Command failed."}`).catch(() => {});
}
});

client.login(process.env.DISCORD_TOKEN || process.env.TOKEN);
