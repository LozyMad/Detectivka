const cabinetPage = '/profile';
const loginPage = '/account-login?next=%2Fprofile';

async function cabinetEntryDestination(token, authenticate) {
  if (!token) return loginPage;
  try {
    return await authenticate(token) ? cabinetPage : loginPage;
  } catch (error) {
    if (error.status === 401) return loginPage;
    // Keep the existing cabinet error/retry screen for temporary service failures.
    return cabinetPage;
  }
}

module.exports = { cabinetEntryDestination };
