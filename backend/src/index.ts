import 'dotenv/config';
import { createApp } from './app';

const PORT = Number(process.env.PORT || 4000);
const app = createApp();

app.listen(PORT, () => {
  console.log(`Worli Dairy Backend listening on http://localhost:${PORT}`);
});
