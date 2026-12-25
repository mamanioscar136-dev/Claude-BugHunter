# `/doctor`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

Alias: `/checkup`. Es una [skill incluida](https://code.claude.com/docs/en/skills#bundled-skills) en Claude Code.

## Qué hace

Hace una revisión de tu configuración, diagnostica problemas y propone correcciones. Claude informa primero y **pide confirmación antes de cambiar nada**. Revisa:

- **Instalación**: instalaciones duplicadas o sobrantes, problemas de `PATH`, archivos de configuración ilegibles y si hay una versión más nueva.
- **Extensiones**: skills, servidores MCP y plugins sin usar comparados con lo que cuestan en contexto, y hooks lentos.
- **Archivos `CLAUDE.md`**: duplicados, contenido que Claude podría deducir del código y guía que convendría mover a skills.
- **Permisos**: ofrece usar el modo automático por defecto y preaprobar comandos de solo lectura que se deniegan a menudo.
- **Uso** (planes Pro, Max, Ultra, Team o Enterprise): cambios recomendados para reducir el consumo, medido en los últimos 7 días.

Con el subcomando `prompt-audit`, en lugar de la revisión, audita tus `CLAUDE.md`, skills y demás configuración en busca de instrucciones desactualizadas o contradictorias. Requiere Claude Code v2.1.283 o posterior.

Para un diagnóstico de la instalación de solo lectura sin abrir una sesión, ejecuta `claude doctor` en la terminal.

## Cuándo usarlo

- Cuando Claude Code se comporta de forma extraña o no arranca bien.
- Después de instalar varios plugins (como este) para ver cuánto contexto consumen.
- Para limpiar un `CLAUDE.md` que ha crecido demasiado.

## Sintaxis

```
/doctor [prompt-audit [ruta]]
```

## Ejemplos

```
> /doctor
> /doctor prompt-audit
> /doctor prompt-audit ./CLAUDE.md
```

```bash
claude doctor   # desde la terminal, solo lectura
```
