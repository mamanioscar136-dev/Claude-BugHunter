# `/permissions`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

Alias: `/allowed-tools`

## Qué hace

Gestiona las reglas de permisos de herramientas: **allow** (permitir), **ask** (preguntar) y **deny** (denegar). Abre un diálogo interactivo donde puedes:

- Ver las reglas por ámbito.
- Añadir o quitar reglas.
- Gestionar los directorios de trabajo.
- Revisar las denegaciones recientes del modo automático.
- Ver y editar las reglas del clasificador del modo automático en la pestaña **Auto mode**.

En la app de escritorio, edita los archivos de configuración en lugar de usar el diálogo.

## Cuándo usarlo

- Cuando Claude pide permiso una y otra vez para el mismo comando seguro.
- Para prohibir siempre una acción peligrosa (por ejemplo, ejecutar herramientas contra hosts fuera del alcance).
- Para revisar por qué el modo automático bloqueó algo.

## Sintaxis

```
/permissions
```

## Ejemplo

```
> /permissions
```

En el diálogo, añade una regla **allow** como `Bash(python3 scripts/cbh.py:*)` para no tener que aprobar cada ejecución del CLI `cbh`, o una regla **deny** como `Bash(rm -rf:*)`.
