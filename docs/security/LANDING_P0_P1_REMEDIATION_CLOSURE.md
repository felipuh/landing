# Cierre técnico Landing · auditoría del 23 de noviembre de 2026

| Hallazgo | Causa y cambio integrado | Evidencia de regresión |
|---|---|---|
| P0-01 | El decodificador podía lanzar URIError fuera del handler. La frontera HTTP devuelve errores fijos. El servidor sirve el build público con comprobación de ruta canónica. La feature limita el fallback a rutas de producto y development admite sólo sus seis archivos públicos. | HTTP 400/403, recuperación tras cada entrada inválida, solicitudes concurrentes, enlaces simbólicos, archivos privados y recurso inexistente. |
| P1-01 | Los POST esperaban al upstream indefinidamente. El presupuesto de 8 s por defecto cubre cabeceras y cuerpo, configurable entre 5 y 10 s. Se aborta la conexión, sin reintento ni redirección. | Upstream silencioso y cuerpo detenido devuelven 504. La prueba comprueba el cierre de ambos sockets. |
| P1-02 | Un catch común confundía red y validación. El proxy separa JSON inválido, exceso de 1 MiB, cuota, indisponibilidad y errores de gateway. Limita también la lectura upstream. | 201, 400, 413, 429, 502, 503, 504, desconexión y JSON inválido. |
| P1-03 | Todos los visitantes tras Nginx consumían una cuota. Sólo peers configurados pueden aportar X-Real-IP, que Nginx sobrescribe. Se normalizan IPv4, IPv6 y direcciones mapeadas. | Peers directos, dos visitantes, cabeceras ambiguas, intento de cambiar X-Forwarded-For y sexta solicitud rechazada. |
| P1-04 | Las claves antiguas permanecían en memoria. Ventana deslizante de cinco intentos por 15 minutos. Limpieza por acceso y temporizador de un minuto, máximo 128 eliminaciones por pasada y 10 000 claves. | Reloj controlado, frontera de ventana, límite estricto, rechazo en saturación y conservación de cuotas activas. |
| P1-05 | El smoke permitía usar dist versionado. La feature aparta ese dist, instala por lock, compila TS/Vite y prueba el resultado con HTTP y Chromium. Development empaqueta su HTML/JS/CSS original y compara los seis archivos servidos byte por byte. | Push por SHA, Node 24, npm ci y pruebas de las páginas propias de cada rama. |

| Rama / incremento | SHA | GitHub Actions |
|---|---|---|
| Feature · CI | 55eeaa496e14255a08e045ade2689d544d3ab91e | [Build y navegador](https://github.com/felipuh/landing/actions/runs/47365295665) |
| Feature · servidor | 6b2326a1f1ef3da35aaa9a8347932353a79d3286 | [HTTP](https://github.com/felipuh/landing/actions/runs/47365299669) |
| Feature · proxy | 980702ba061e180c22d5379cf1e745fac92820d5 | [Gateway](https://github.com/felipuh/landing/actions/runs/47365487256) |
| Feature · cuotas | 4f92a935639021ba6794c9b1e5eaf3e256e783c9 | [Certificación feature](https://github.com/felipuh/landing/actions/runs/47365621839) |
| Development · promoción focalizada | 1dbe9f0dd04c32464b166d275bac8ba93dfc9c73 | [Build y HTTP](https://github.com/felipuh/landing/actions/runs/47365866676) |
| Development · navegador del portfolio | e02a6e614148700f92177976757f6539ba59ec3b | [Certificación development](https://github.com/felipuh/landing/actions/runs/47365953247) |

Gitleaks examinó los cuatro incrementos funcionales de feature y los dos de development sin detectar secretos.
El Design System beta.1 queda cubierto como dependencia vendorizada de la build y las cinco pruebas de navegador de feature. Development conserva su portfolio estático y sus fuentes externas bajo CSP.

## Operación

El proceso y el directorio del build deben quedar bajo control del operador. Con Nginx local se requiere un listener privado y control de los procesos capaces de conectar desde el peer confiable. La identidad utiliza exclusivamente la dirección que Nginx sobrescribe. La cuota en memoria se reinicia con el proceso. Más de una réplica requeriría coordinación entre instancias. En saturación se rechazan identidades nuevas hasta liberar capacidad.

Las regresiones utilizan un upstream simulado y credenciales de prueba. Un despliegue o una validación empresarial requieren autorización independiente. Se conservan SECURITY_SETUP_FORMAL_PASS=BLOCKED, ISO_SMART_INTEGRAL_ACCEPTANCE_READY=FALSE, CONTROLLED_PILOT_READY=FALSE y PRODUCTION_READY=FALSE.
