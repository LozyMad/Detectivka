// Old entry URLs remain usable without serving the retired role-selection page.
const paths = new Set(['/login', '/login/', '/login.html', '/enter', '/enter/', '/enter.html']);
module.exports = function legacyLogin(req, res, next) {
  if (!['GET', 'HEAD'].includes(req.method) || !paths.has(req.path)) return next();
  const index = req.originalUrl.indexOf('?');
  const query = index < 0 ? '' : req.originalUrl.slice(index);
  res.redirect(301, '/profile' + query);
};
