"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DB_PATH = void 0;
exports.openReadonly = openReadonly;
exports.openReadWrite = openReadWrite;
exports.getDb = getDb;
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const DB_PATH = process.env.ROOT_DAEMON_DB_PATH ?? '/var/lib/root-daemon/root-daemon.db';
exports.DB_PATH = DB_PATH;
// Read-only connection for queries
function openReadonly() {
    return new better_sqlite3_1.default(DB_PATH, { readonly: true });
}
// Read-write connection for approve/confirm writes
function openReadWrite() {
    return new better_sqlite3_1.default(DB_PATH);
}
// Singleton readonly db for general use
let _db = null;
function getDb() {
    if (!_db) {
        _db = openReadonly();
    }
    return _db;
}
