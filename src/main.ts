import '@fontsource/mochiy-pop-one/400.css';
import '@fontsource/m-plus-rounded-1c/500.css';
import '@fontsource/m-plus-rounded-1c/800.css';
import './style.css';
import { App } from './app/App';

const app = new App();
void app.boot();
// 開発中の確かめ用
if (import.meta.env.DEV) (window as unknown as { __app: App }).__app = app;
