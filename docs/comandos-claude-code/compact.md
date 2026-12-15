# `/compact`

> Fuente: [documentación oficial de Claude Code](https://code.claude.com/docs/en/commands), verificada el 15 de diciembre de 2026. Es un comando integrado de Claude Code, no de este plugin.

## Qué hace

Libera contexto resumiendo la conversación hasta el momento. Puedes pasar instrucciones para que el resumen se centre en lo que te importa.

Tras compactar, el prompt del sistema sigue aplicándose, y el `CLAUDE.md` de la raíz del proyecto y la memoria automática se recargan desde disco. Ver [qué sobrevive a la compactación](https://code.claude.com/docs/en/context-window#what-survives-compaction).

## Cuándo usarlo

- Cuando `/context` muestra que la ventana está casi llena.
- Al terminar una fase larga (por ejemplo, el reconocimiento) y antes de empezar otra, conservando solo lo importante.

## Sintaxis

```
/compact [instrucciones]
```

## Ejemplos

```
> /compact
> /compact Conserva los hallazgos confirmados y los endpoints en alcance; descarta la salida de los escaneos.
```
