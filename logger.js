const { createLogger, format, transports } = require('winston');


 logger = createLogger({
  level: 'info', // change to 'debug' for more detailed logs
  format: format.combine(
    format.timestamp(),
    format.printf(({ timestamp, level, message }) => `${timestamp} [${level.toUpperCase()}] ${message}`)
  ),
  transports: [
    new transports.Console(),
    new transports.File({ filename: 'logs/app.log' }),
  ],
});


module.exports = logger;