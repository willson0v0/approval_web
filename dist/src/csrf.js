"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.csrfMiddleware = void 0;
const csurf_1 = __importDefault(require("csurf"));
exports.csrfMiddleware = (0, csurf_1.default)({
    cookie: false, // use session-based CSRF
});
