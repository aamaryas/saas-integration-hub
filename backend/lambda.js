"use strict";

const serverless = require("serverless-http");
const { createApp } = require("./server");

const app = createApp({ useAwsServices: true });

module.exports.handler = serverless(app);
