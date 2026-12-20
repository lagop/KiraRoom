# Página de prueba de voz

Una página suelta, fuera de KiraRoom, para responder con un móvil en la mano a lo que no se puede saber
desde el ordenador. No usa la base de datos, ni cuentas, ni el Copiloto, ni datos de clientas: los nombres
que aparecen son inventados.

Qué mide:

1. Qué micrófono usa el dispositivo (el del móvil o el de los auriculares).
2. Si oye «Oye Kira» y cuántas veces salta sin que nadie lo diga.
3. Si el móvil puede hablar sin que se toque antes la pantalla.
4. Cómo transcribe cada proveedor la misma frase, uno al lado del otro.

El reconocimiento de «Oye Kira» y la captura de audio son los mismos ficheros que usa el panel
(`packages/frontend/lib/voice`): lo que se mide aquí es lo que hará KiraRoom.

## Probarla en este ordenador

```
node tools/voice-lab/build.mjs
VOICE_LAB_PASSWORD=... node tools/voice-lab/server.mjs
```

Abre http://localhost:4173 (usuario cualquiera, contraseña la de la variable). El micrófono solo funciona en
localhost o con https, así que para probar con el móvil hay que publicarla con https.

## Variables

| Variable | Para qué |
| --- | --- |
| `VOICE_LAB_PASSWORD` | Obligatoria (10 caracteres o más): sin ella no arranca. Evita que otra persona gaste las claves. |
| `DEEPGRAM_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY` | Las que haya. Sin ninguna, funcionan las pruebas 1 a 3. |
| `PORT` | 4173 si no se dice otra cosa. |

Las grabaciones se envían a los proveedores y la página no las guarda. Como mucho, 300 pruebas de
transcripción por arranque.
