import { createServer } from 'node:http';
import { createApp } from './app.mjs';
import { settings } from './auth.mjs';

try {
  const config = settings(process.env);
  const app = createApp({ env: process.env });
  const server = createServer(app);
  server.once('close', app.close);
  server.on('error', () => {
    app.close();
    console.error('Could not start the server. Check the listen address and port.');
    process.exitCode = 1;
  });
  server.listen(config.port, config.host, () =>
    console.log('Plateau Detective ready at ' + config.origin + '/?mode=demo')
  );
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close();
      server.closeAllConnections();
    });
  }
} catch {
  console.error('Check PORT and HEVY_REDIRECT_URI in the service configuration.');
  process.exitCode = 1;
}
