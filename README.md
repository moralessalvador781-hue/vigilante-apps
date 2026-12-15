# Vigilante de Apps 👁️

Igual que UptimeRobot, pero propio y gratis. Vigila las apps en vivo de Salvador cada 5 minutos.

## Qué hace
- Precargadas sus 9 apps: Ejercicio y Nutrición, Doctor Claro, La Plaza, Citas Cancún, Instituto Nova Tech, Colegio Patria en Línea, Curso de IA, El Oráculo y Salidas Ferries.
- Estado en vivo 🟢/🔴, tiempo de respuesta, activo 24 h / 7 días / 30 días.
- Alerta cuando una app se cae (2 fallas seguidas, para no alarmar por un parpadeo) y cuando vuelve, con minutos caída.
- Incidentes con inicio y fin.
- **Informe semanal** tipo UptimeRobot: activo general %, incidentes, tiempo caído; se manda solo los lunes ~8:00 America/Cancun y se ve en la portada y en `/api/report/weekly`.
- Alertas: en la app siempre; por correo si se ponen `BREVO_API_KEY` + `ALERT_EMAIL` + `ALERT_FROM_EMAIL`; por webhook si se pone `ALERT_WEBHOOK_URL`.
- **Fundador total, gratis de por vida:** primera visita crea su PIN (o variable `FOUNDER_PIN` en Render). Con PIN: agregar/quitar/pausar apps y revisar todas ahora. Sin PIN nadie administra.
- Instalable en el teléfono (PWA), sesión guardada.
- Sin cobros, sin planes, sin tarjeta.

## Desplegar gratis (Render + Neon)
1. Crear repo GitHub `vigilante-apps` y subir esta carpeta.
2. Neon: proyecto nuevo propio en **Free ($0)**, copiar su `DATABASE_URL`.
3. Render: New → Blueprint con `render.yaml` (plan free) o Web Service Node gratis: build `npm install`, start `npm start`, health `/health`.
4. Variables en Render: `DATABASE_URL` (Neon), `FOUNDER_PIN` (opcional), y para correo `BREVO_API_KEY`, `ALERT_EMAIL`, `ALERT_FROM_EMAIL`.
5. Tras cada push: Manual Deploy → Deploy latest commit.

Sin `DATABASE_URL` funciona igual con archivo local (en Render gratis el archivo se borra al reiniciar; por eso Neon).

## Nota honesta
En Render gratis el servicio se duerme sin visitas; el chequeo cada 5 min corre mientras está despierto. Para vigilar 24/7 sin dormir, apuntarle un ping externo gratuito a `/health` cada 5 min (como ya se hace con Ejercicio y Nutrición) o dejarlo en un servicio que no duerma. El informe y las alertas salen en cuanto despierta y detecta la caída.

## Probar
`npm test` — levanta el servidor, crea fundador, agrega app, pide informe semanal y hace chequeo real.
