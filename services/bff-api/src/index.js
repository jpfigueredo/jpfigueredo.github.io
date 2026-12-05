import { createApp } from './app.js';

const port = process.env.PORT || 8080;
const server = createApp().listen(port, () => {
  // The bound port (PORT=0 picks a free one, as the tests do).
  console.log(`bff-api listening on :${server.address().port}`);
});
