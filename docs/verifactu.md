# Verifactu: probarlo con la AEAT y activarlo

Estado a 26 de diciembre de 2026: construido y **apagado** en producción. Ningún salón puede activarlo mientras `FISCAL_SUBMISSION_ENABLED` esté vacío. Este documento sustituye a la sección «Cutover to AEAT sandbox» de `saas-admin-runbook.md`, que describe direcciones que ya no existen.

## 1. Prueba con la AEAT (entorno de pruebas, sin efecto fiscal)

Hace falta un certificado electrónico cualificado del titular (el de persona física de la FNMT sirve), en un archivo `.p12` o `.pfx` con contraseña. Desde el ordenador del titular:

```powershell
npm run verifactu:prueba --prefix packages/backend
```

Pide el archivo y la contraseña. La contraseña no se ve al escribir y no se guarda; el archivo no se copia. Envía facturas inventadas a nombre del titular, tarda unos 3 minutos y deja un informe en `<carpeta personal>/kiraroom-verifactu-prueba/<fecha>`, junto con los mensajes enviados y recibidos.

- `verifactu:ensayo`: sin certificado ni conexión. No demuestra nada sobre la AEAT.
- `verifactu:prueba:sello`: si es un certificado de sello.

Usa los mismos servicios que emiten y envían las facturas de un salón (`VerifactuRecordsService`, `VerifactuDispatcher`), sobre datos en memoria. Nunca envía a producción.

### Lo que la prueba tiene que decidir

Los documentos oficiales se contradicen en dos puntos. Se envían las dos lecturas del primero y la vigente del segundo:

| Punto | Validaciones v1.2.2 | Preguntas frecuentes (14-12-2026) | Lo que hace KiraRoom |
|---|---|---|---|
| Canarias, pequeño empresario que no cobra IGIC | E7 | E6 | Ofrece las dos; E7 es la recomendada |
| Clave de régimen con IPSI | Obligatoria; sin ella, rechazo desde el 1-1-2027 | No se rellena (cita una versión anterior de las validaciones) | La envía |

## 2. Antes de activarlo en producción

1. La prueba anterior, sin nada por revisar.
2. Firmar la declaración responsable: `VERIFACTU_DECLARATION_DATE` y `VERIFACTU_DECLARATION_PLACE`. Se publica en `/legal/verifactu`. La firma el productor, para la versión exacta de `SYSTEM.version`: cualquier cambio posterior en cómo se generan o envían los registros pide versión y declaración nuevas.
3. `VERIFACTU_ENV=production` y `FISCAL_SUBMISSION_ENABLED=1`. Con lo segundo y sin lo primero, los registros van al entorno de pruebas.
4. Reescribir el artículo de ayuda `verifactu-y-ticketbai`.
5. Un salón propio primero, con una factura real y su QR comprobado.

## 3. La mención de la exención en la factura

Una factura al 0 % por una exención tiene que indicarla (RD 1619/2012, art. 6.1.j). En Canarias, la del régimen del pequeño empresario debe contener la expresión «exención franquicia fiscal» (Decreto Legislativo 1/2025, art. 91.d, redacción de la Ley 9/2025).

La elige el salón en **Ajustes fiscales → Qué significa el 0 % en tus facturas**, también sin Verifactu, y se guarda en cada factura al emitirla. Las emitidas antes no cambian.
