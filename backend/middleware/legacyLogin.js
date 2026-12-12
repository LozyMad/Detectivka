// Old entry URLs keep working without the retired selection and credential screens.
const playerPaths = new Set(['/login', '/login/', '/login.html', '/enter', '/enter/', '/enter.html']);
const roomPaths = new Set(['/game-login', '/game-login/', '/game-login.html']);
module.exports = function legacyLogin(req, res, next) {
  if (!['GET', 'HEAD'].includes(req.method)) return next();
  const destination = playerPaths.has(req.path) ? '/profile' : roomPaths.has(req.path) ? '/room' : null;
  if (!destination) return next();
  const index = req.originalUrl.indexOf('?');
  const query = index < 0 ? '' : req.originalUrl.slice(index);
  res.redirect(301, destination + query);
};
