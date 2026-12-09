import { createApp } from 'vue'

import App from './App.vue'
import { startRouter } from './router'
import './styles/global.css'

const app = createApp(App)
startRouter()
app.mount('#app')
