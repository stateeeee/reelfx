// Font in più rispetto ai template TXTFX: quelli dei preset nuovi (fonts/fx) e l'elenco di "Font e colori".
export const FX_FONTS = ['Anton', 'UnifrakturCook', 'MonaExp900', 'ArchivoExp900', 'Gloock', 'SairaXC900', 'ArchivoBlack', 'BodoniI900', 'TitanOne', 'TiltNeon', 'HubotExp900',
  'Sedgwick', 'Syne800', 'BebasNeue', 'BarlowCondI800', 'PlayfairI800', 'Montserrat800', 'Montserrat900', 'TeXGyreHerosBold', 'DelaGothic', 'BigShoulders900', 'SofiaXC900',
  'PirataOne', 'InterTight800', 'Abril', 'BowlbyOne', 'SpecialElite', 'Rozha', 'TinosBI', 'CourierPrime700', 'Rubik800', 'DMSerifI', 'LeagueGothic', 'Unbounded900', 'Silkscreen700', 'SpaceMono700'];
// elenco mostrato all'utente: i più usati per i sottotitoli, poi quelli da titolo, poi i due con le grazie
const g = (id, name) => ({ id, name, file: `fonts/fx/${id}.ttf` });
export const SUB_FONTS = [
  g('TeXGyreHerosBold', 'Helvetica'), g('Montserrat800', 'Montserrat'), { id: 'Arial-BoldMT', name: 'Arial' }, g('Poppins700', 'Poppins'), g('InterTight800', 'Inter Tight'),
  g('TikTokSans800', 'TikTok Sans'), g('Figtree800', 'Figtree'), g('Jost700', 'Jost'), g('LeagueSpartan800', 'League Spartan'), g('ArchivoBlack', 'Archivo Black'),
  g('RobotoCond800', 'Roboto Condensed'), g('Oswald700', 'Oswald'), { id: 'Anton', name: 'Anton' }, g('BebasNeue', 'Bebas Neue'), { id: 'Impact', name: 'Impact' },
  { id: 'AkiraExpanded-SuperBold', name: 'Akira Expanded' }, g('InstrumentI', 'Instrument Serif'), g('PlayfairI800', 'Playfair Display'),
];
