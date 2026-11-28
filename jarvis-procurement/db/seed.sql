SET NAMES utf8mb4;
-- =====================================================================
-- Parámetros iniciales de costo de importación (Bolivia / Santa Cruz)
--
-- TODOS se cargan como kind='estimated'. Son valores de partida para que
-- la calculadora funcione; el administrador DEBE reemplazarlos por datos
-- confirmados (cotización de su forwarder, despachante de aduana,
-- arancel NANDINA vigente de la Aduana Nacional) y marcarlos 'confirmed'.
-- La calculadora muestra siempre la fuente y la fecha de cada parámetro.
-- =====================================================================
INSERT INTO cost_parameters (param_key, scope, value, unit, kind, source, source_date, notes) VALUES
('sea_freight_per_cbm',        'global', 95.00,  'usd_per_cbm', 'estimated', 'Valor de partida — reemplazar con cotización del forwarder (LCL Shanghai/Ningbo→Arica)', '2026-11-28', 'Flete marítimo consolidado LCL'),
('origin_charges_exw',         'global', 150.00, 'usd',         'estimated', 'Valor de partida — gastos en origen cuando la cotización es EXW', '2026-11-28', 'Recojo, despacho de exportación en China'),
('insurance_pct',              'global', 0.5000, 'pct',         'estimated', 'Valor de partida — prima de póliza de carga', '2026-11-28', 'Sobre (FOB + flete). Sin póliza, la Aduana puede aplicar un seguro presunto: verificar con su despachante'),
('port_charges_arica',         'global', 180.00, 'usd',         'estimated', 'Valor de partida — gastos portuarios / ASP-B en Arica', '2026-11-28', 'Verificar tarifa vigente ASP-B y terminal'),
('land_freight_arica_border',  'global', 0.00,   'usd',         'estimated', 'Valor de partida — incluido en tramo hasta Santa Cruz si el transportista cotiza puerta a puerta', '2026-11-28', 'Parte del CIF frontera (base imponible)'),
('land_freight_border_scz',    'global', 450.00, 'usd',         'estimated', 'Valor de partida — transporte terrestre Arica→Santa Cruz (carga consolidada)', '2026-11-28', 'Ajustar por peso/volumen real'),
('ga_rate_pct',                'global', 10.0000,'pct',         'estimated', 'Valor de partida — Gravamen Arancelario: consultar NANDINA vigente (Aduana Nacional de Bolivia) para el código SA del producto', '2026-11-28', 'Usar scope hs:<código> para tasas por partida'),
('iva_nominal_pct',            'global', 13.0000,'pct',         'estimated', 'Ley 843 (IVA 13% nominal; tasa efectiva ~14,94% sobre base de importación) — confirmar con despachante', '2026-11-28', 'Se calcula como 13/(1-0,13) sobre CIF+GA+ICE'),
('ice_rate_pct',               'global', 0.0000, 'pct',         'estimated', 'Solo aplica a ciertos bienes (bebidas, vehículos, etc.) — verificar', '2026-11-28', NULL),
('customs_broker_pct',         'global', 1.0000, 'pct',         'estimated', 'Valor de partida — honorarios del despachante sobre CIF', '2026-11-28', 'Suele haber un mínimo; ver customs_broker_min'),
('customs_broker_min',         'global', 150.00, 'usd',         'estimated', 'Valor de partida — honorario mínimo despachante', '2026-11-28', NULL),
('storage_and_misc',           'global', 120.00, 'usd',         'estimated', 'Valor de partida — almacenaje en recinto aduanero, verificación, otros', '2026-11-28', NULL),
('bank_transfer_pct',          'global', 1.0000, 'pct',         'estimated', 'Valor de partida — comisión bancaria por transferencia al exterior', '2026-11-28', 'Verificar con su banco; puede incluir ITF'),
('fx_bob_per_usd',             'global', 6.9600, 'bob_per_usd', 'estimated', 'Valor de partida — tipo de cambio oficial histórico BCB; actualizar con el tipo de cambio real de su operación', '2026-11-28', 'El tipo de cambio efectivo puede diferir del oficial')
ON DUPLICATE KEY UPDATE param_key = param_key;
