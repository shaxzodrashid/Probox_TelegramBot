// Test processes never load the checkout's credentials or connect to real services.
require('dotenv').config = () => ({ parsed: {} });
Object.assign(process.env, {
  NODE_ENV: 'production',
  BOT_TOKEN: '123:offline',
  API_HOST: '127.0.0.1',
  API_KEY: 'offline',
  DB_HOST: '127.0.0.1',
  DB_PORT: '1',
  REDIS_HOST: '127.0.0.1',
  REDIS_PORT: '1',
  SUPPORT_GROUP_ID: '-1001234567890',
  ERROR_NOTIFICATION_CHAT_ID: '',
  GEMINI_API_KEY: '',
});
require('ioredis').prototype.connect = async function () {
  this.status = 'end';
};
const { Socket } = require('node:net');
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  // The HANA driver uses a process-local named pipe on Windows.
  if (args[0]?.[0]?.path) return connect.apply(this, args);
  throw new Error('Unexpected network connection in offline test');
};
