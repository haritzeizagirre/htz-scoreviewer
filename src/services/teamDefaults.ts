import type {
  SportCategory,
  PlayerInfo,
  MatchStream,
  MatchMapGame,
} from './types';

/**
 * Retorna las plantillas y jugadores titulares oficiales de los clubes/equipos más reconocidos.
 */
export function getKnownTeamRoster(teamName: string, game: SportCategory): PlayerInfo[] {
  const tn = (teamName || '').toLowerCase().trim();

  // REAL MADRID (Fútbol)
  if (tn.includes('real madrid')) {
    return [
      { id: 'rma-1', name: 'Thibaut Courtois', nickname: 'Courtois', role: 'Portero', nationality: 'BE', number: 1 },
      { id: 'rma-2', name: 'Dani Carvajal', nickname: 'Carvajal', role: 'Lateral Derecho', nationality: 'ES', number: 2 },
      { id: 'rma-3', name: 'Éder Militão', nickname: 'Militão', role: 'Defensa Central', nationality: 'BR', number: 3 },
      { id: 'rma-4', name: 'Antonio Rüdiger', nickname: 'Rüdiger', role: 'Defensa Central', nationality: 'DE', number: 22 },
      { id: 'rma-5', name: 'Ferland Mendy', nickname: 'Mendy', role: 'Lateral Izquierdo', nationality: 'FR', number: 23 },
      { id: 'rma-6', name: 'Federico Valverde', nickname: 'Valverde', role: 'Centrocampista', nationality: 'UY', number: 8 },
      { id: 'rma-7', name: 'Aurélien Tchouaméni', nickname: 'Tchouaméni', role: 'Pivote', nationality: 'FR', number: 14 },
      { id: 'rma-8', name: 'Jude Bellingham', nickname: 'Bellingham', role: 'Mediapunta', nationality: 'GB', number: 5 },
      { id: 'rma-9', name: 'Rodrygo Goes', nickname: 'Rodrygo', role: 'Extremo Derecho', nationality: 'BR', number: 11 },
      { id: 'rma-10', name: 'Kylian Mbappé', nickname: 'Mbappé', role: 'Delantero Centro', nationality: 'FR', number: 9 },
      { id: 'rma-11', name: 'Vinícius Júnior', nickname: 'Vini Jr.', role: 'Extremo Izquierdo', nationality: 'BR', number: 7 },
    ];
  }

  // BARCELONA (Fútbol)
  if (tn.includes('barcelona') || tn.includes('barça')) {
    return [
      { id: 'fcb-1', name: 'Marc-André ter Stegen', nickname: 'Ter Stegen', role: 'Portero', nationality: 'DE', number: 1 },
      { id: 'fcb-2', name: 'Jules Koundé', nickname: 'Koundé', role: 'Lateral Derecho', nationality: 'FR', number: 23 },
      { id: 'fcb-3', name: 'Pau Cubarsí', nickname: 'Cubarsí', role: 'Defensa Central', nationality: 'ES', number: 2 },
      { id: 'fcb-4', name: 'Iñigo Martínez', nickname: 'Iñigo Martínez', role: 'Defensa Central', nationality: 'ES', number: 5 },
      { id: 'fcb-5', name: 'Alejandro Balde', nickname: 'Balde', role: 'Lateral Izquierdo', nationality: 'ES', number: 3 },
      { id: 'fcb-6', name: 'Marc Casadó', nickname: 'Casadó', role: 'Pivote', nationality: 'ES', number: 17 },
      { id: 'fcb-7', name: 'Pedri González', nickname: 'Pedri', role: 'Interior', nationality: 'ES', number: 8 },
      { id: 'fcb-8', name: 'Dani Olmo', nickname: 'Dani Olmo', role: 'Mediapunta', nationality: 'ES', number: 20 },
      { id: 'fcb-9', name: 'Lamine Yamal', nickname: 'Lamine Yamal', role: 'Extremo Derecho', nationality: 'ES', number: 19 },
      { id: 'fcb-10', name: 'Robert Lewandowski', nickname: 'Lewandowski', role: 'Delantero Centro', nationality: 'PL', number: 9 },
      { id: 'fcb-11', name: 'Raphinha Dias', nickname: 'Raphinha', role: 'Extremo Izquierdo', nationality: 'BR', number: 11 },
    ];
  }

  // REAL SOCIEDAD (Fútbol)
  if (tn.includes('sociedad')) {
    return [
      { id: 'rso-1', name: 'Álex Remiro', nickname: 'Remiro', role: 'Portero', nationality: 'ES', number: 1 },
      { id: 'rso-2', name: 'Jon Aramburu', nickname: 'Aramburu', role: 'Lateral Derecho', nationality: 'VE', number: 27 },
      { id: 'rso-3', name: 'Igor Zubeldia', nickname: 'Zubeldia', role: 'Defensa Central', nationality: 'ES', number: 5 },
      { id: 'rso-4', name: 'Nayef Aguerd', nickname: 'Aguerd', role: 'Defensa Central', nationality: 'MA', number: 21 },
      { id: 'rso-5', name: 'Javi López', nickname: 'Javi López', role: 'Lateral Izquierdo', nationality: 'ES', number: 12 },
      { id: 'rso-6', name: 'Martín Zubimendi', nickname: 'Zubimendi', role: 'Pivote', nationality: 'ES', number: 4 },
      { id: 'rso-7', name: 'Luka Sučić', nickname: 'Sučić', role: 'Interior', nationality: 'HR', number: 24 },
      { id: 'rso-8', name: 'Brais Méndez', nickname: 'Brais Méndez', role: 'Interior', nationality: 'ES', number: 23 },
      { id: 'rso-9', name: 'Takefusa Kubo', nickname: 'Take Kubo', role: 'Extremo Derecho', nationality: 'JP', number: 14 },
      { id: 'rso-10', name: 'Mikel Oyarzabal', nickname: 'Oyarzabal', role: 'Delantero / Capitán', nationality: 'ES', number: 10 },
      { id: 'rso-11', name: 'Sergio Gómez', nickname: 'Sergio Gómez', role: 'Extremo Izquierdo', nationality: 'ES', number: 17 },
    ];
  }

  // BAYERN MUNICH (Fútbol)
  if (tn.includes('bayern')) {
    return [
      { id: 'bay-1', name: 'Manuel Neuer', nickname: 'Neuer', role: 'Portero', nationality: 'DE', number: 1 },
      { id: 'bay-2', name: 'Joshua Kimmich', nickname: 'Kimmich', role: 'Lateral / Pivote', nationality: 'DE', number: 6 },
      { id: 'bay-3', name: 'Dayot Upamecano', nickname: 'Upamecano', role: 'Defensa Central', nationality: 'FR', number: 2 },
      { id: 'bay-4', name: 'Kim Min-jae', nickname: 'Min-jae', role: 'Defensa Central', nationality: 'KR', number: 3 },
      { id: 'bay-5', name: 'Alphonso Davies', nickname: 'Davies', role: 'Lateral Izquierdo', nationality: 'CA', number: 19 },
      { id: 'bay-6', name: 'Aleksandar Pavlović', nickname: 'Pavlović', role: 'Pivote', nationality: 'DE', number: 45 },
      { id: 'bay-7', name: 'Jamal Musiala', nickname: 'Musiala', role: 'Mediapunta', nationality: 'DE', number: 42 },
      { id: 'bay-8', name: 'Michael Olise', nickname: 'Olise', role: 'Extremo Derecho', nationality: 'FR', number: 17 },
      { id: 'bay-9', name: 'Leroy Sané', nickname: 'Sané', role: 'Extremo Izquierdo', nationality: 'DE', number: 10 },
      { id: 'bay-10', name: 'Harry Kane', nickname: 'Kane', role: 'Delantero Centro', nationality: 'GB', number: 9 },
      { id: 'bay-11', name: 'Thomas Müller', nickname: 'Müller', role: 'Segundo Delantero', nationality: 'DE', number: 25 },
    ];
  }

  // G2 ESPORTS
  if (tn.includes('g2')) {
    if (game === 'VALORANT') {
      return [
        { id: 'g2-v1', name: 'Jacob Batchelor', nickname: 'valyn', role: 'In-Game Leader (Controlador)', nationality: 'US' },
        { id: 'g2-v2', name: 'Nathan Orf', nickname: 'leaf', role: 'Duelista / Centinela', nationality: 'US' },
        { id: 'g2-v3', name: 'Trent Cairns', nickname: 'trent', role: 'Iniciador', nationality: 'US' },
        { id: 'g2-v4', name: 'Jonah Pulice', nickname: 'JonahP', role: 'Flex / Iniciador', nationality: 'CA' },
        { id: 'g2-v5', name: 'Alexander Mor', nickname: 'jawgemo', role: 'Duelista', nationality: 'KH' },
      ];
    }
    return [
      { id: 'g2-l1', name: 'Sergen Çelik', nickname: 'BrokenBlade', role: 'Toplaner', nationality: 'DE' },
      { id: 'g2-l2', name: 'Martin Sundelin', nickname: 'Yike', role: 'Jungler', nationality: 'SE' },
      { id: 'g2-l3', name: 'Rasmus Winther', nickname: 'Caps', role: 'Midlaner', nationality: 'DK' },
      { id: 'g2-l4', name: 'Steven Liv', nickname: 'Hans Sama', role: 'ADC (Tirador)', nationality: 'FR' },
      { id: 'g2-l5', name: 'Mihael Mehle', nickname: 'Mikyx', role: 'Support', nationality: 'SI' },
    ];
  }

  // TEAM LIQUID
  if (tn.includes('liquid') || tn === 'tl') {
    if (game === 'VALORANT') {
      return [
        { id: 'tl-v1', name: 'Ayaz Akhmetshin', nickname: 'nAts', role: 'Centinela / Flex', nationality: 'RU' },
        { id: 'tl-v2', name: 'Seymon Borchev', nickname: 'purp0', role: 'Duelista', nationality: 'RU' },
        { id: 'tl-v3', name: 'Nikita Cherednichenko', nickname: 'trexx', role: 'Iniciador', nationality: 'RU' },
        { id: 'tl-v4', name: 'Dominykas Lukaševičius', nickname: 'MiniBoo', role: 'Duelista', nationality: 'LT' },
        { id: 'tl-v5', name: 'Kamil Frąckowiak', nickname: 'kamo', role: 'In-Game Leader', nationality: 'PL' },
      ];
    }
  }

  // MOVISTAR KOI
  if (tn.includes('koi')) {
    if (game === 'VALORANT') {
      return [
        { id: 'koi-v1', name: 'Grzegorz Grzegorzewski', nickname: 'grubinho', role: 'In-Game Leader', nationality: 'PL' },
        { id: 'koi-v2', name: 'Kamil Frąckowiak', nickname: 'kamo', role: 'Duelista', nationality: 'PL' },
        { id: 'koi-v3', name: 'Dom Sulcas', nickname: 'soulcas', role: 'Iniciador', nationality: 'GB' },
        { id: 'koi-v4', name: 'Bogdan Naumov', nickname: 'sheydos', role: 'Centinela', nationality: 'RU' },
        { id: 'koi-v5', name: 'Patryk Kopczyński', nickname: 'starxo', role: 'Iniciador', nationality: 'PL' },
      ];
    }
    return [
      { id: 'koi-l1', name: 'Mathias Jensen', nickname: 'Szygenda', role: 'Toplaner', nationality: 'DK' },
      { id: 'koi-l2', name: 'Mark van Woensel', nickname: 'Markoon', role: 'Jungler', nationality: 'NL' },
      { id: 'koi-l3', name: 'Emil Larsson', nickname: 'Larssen', role: 'Midlaner', nationality: 'SE' },
      { id: 'koi-l4', name: 'David Martínez', nickname: 'Supa', role: 'ADC (Tirador)', nationality: 'ES' },
      { id: 'koi-l5', name: 'Álvaro Fernández', nickname: 'Alvaro', role: 'Support', nationality: 'ES' },
    ];
  }

  // FNATIC
  if (tn.includes('fnatic') || tn === 'fnc') {
    if (game === 'VALORANT') {
      return [
        { id: 'fnc-v1', name: 'Jake Howlett', nickname: 'Boaster', role: 'In-Game Leader (Capitán)', nationality: 'GB' },
        { id: 'fnc-v2', name: 'Nikita Sirmitev', nickname: 'Derke', role: 'Duelista', nationality: 'FI' },
        { id: 'fnc-v3', name: 'Emir Ali Beder', nickname: 'Alfajer', role: 'Centinela', nationality: 'TR' },
        { id: 'fnc-v4', name: 'Timofey Khromov', nickname: 'Chronicle', role: 'Flex / Iniciador', nationality: 'RU' },
        { id: 'fnc-v5', name: 'Kajetan Fabiański', nickname: 'hiro', role: 'Iniciador', nationality: 'PL' },
      ];
    }
    return [
      { id: 'fnc-l1', name: 'Óscar Muñoz', nickname: 'Oscarinin', role: 'Toplaner', nationality: 'ES' },
      { id: 'fnc-l2', name: 'Iván Martín', nickname: 'Razork', role: 'Jungler', nationality: 'ES' },
      { id: 'fnc-l3', name: 'Marek Brázda', nickname: 'Humanoid', role: 'Midlaner', nationality: 'CZ' },
      { id: 'fnc-l4', name: 'Oh Hyeon-taek', nickname: 'Noah', role: 'ADC', nationality: 'KR' },
      { id: 'fnc-l5', name: 'Yoon Se-jun', nickname: 'Jun', role: 'Support', nationality: 'KR' },
    ];
  }

  // TEAM HERETICS
  if (tn.includes('heretics') || tn === 'th') {
    if (game === 'VALORANT') {
      return [
        { id: 'th-v1', name: 'Ričardas Lukaševičius', nickname: 'Boo', role: 'In-Game Leader', nationality: 'LT' },
        { id: 'th-v2', name: 'Benjy Fish', nickname: 'benjyfishy', role: 'Centinela', nationality: 'GB' },
        { id: 'th-v3', name: 'Enes Ecirli', nickname: 'RieNs', role: 'Iniciador', nationality: 'TR' },
        { id: 'th-v4', name: 'Mert Alkan', nickname: 'Wo0t', role: 'Flex / Duelista', nationality: 'TR' },
        { id: 'th-v5', name: 'Patryk Fabiański', nickname: 'paTiTek', role: 'Controlador', nationality: 'PL' },
      ];
    }
  }

  // KARMINE CORP
  if (tn.includes('karmine') || tn === 'kc') {
    if (game === 'VALORANT') {
      return [
        { id: 'kc-v1', name: 'Martin Peňkov', nickname: 'Magnum', role: 'In-Game Leader', nationality: 'CZ' },
        { id: 'kc-v2', name: 'Martin Pátek', nickname: 'marteen', role: 'Duelista', nationality: 'CZ' },
        { id: 'kc-v3', name: 'Marshall Massey', nickname: 'N4RRATE', role: 'Iniciador', nationality: 'US' },
        { id: 'kc-v4', name: 'Tomás Oliveira', nickname: 'tomaszy', role: 'Controlador', nationality: 'PT' },
        { id: 'kc-v5', name: 'Ryad Ensaad', nickname: 'Shin', role: 'Iniciador', nationality: 'FR' },
      ];
    }
  }

  // NAVI (CS2)
  if (tn.includes('navi') || tn.includes('natus vincere')) {
    return [
      { id: 'navi-1', name: 'Aleksi Virolainen', nickname: 'Aleksib', role: 'In-Game Leader', nationality: 'FI' },
      { id: 'navi-2', name: 'Valeriy Vakhovskiy', nickname: 'b1t', role: 'Rifler', nationality: 'UA' },
      { id: 'navi-3', name: 'Mihai Ivan', nickname: 'iM', role: 'Rifler / Entry', nationality: 'RO' },
      { id: 'navi-4', name: 'Justinas Lekavicius', nickname: 'jL', role: 'Rifler / Support', nationality: 'LT' },
      { id: 'navi-5', name: 'Ihor Zhdanov', nickname: 'w0nderful', role: 'AWPer (Francotirador)', nationality: 'UA' },
    ];
  }

  // FAZE CLAN (CS2)
  if (tn.includes('faze')) {
    return [
      { id: 'faze-1', name: 'Finn Andersen', nickname: 'karrigan', role: 'In-Game Leader', nationality: 'DK' },
      { id: 'faze-2', name: 'Håvard Nygaard', nickname: 'rain', role: 'Entry Fragger', nationality: 'NO' },
      { id: 'faze-3', name: 'David Čerňanský', nickname: 'frozen', role: 'Rifler', nationality: 'SK' },
      { id: 'faze-4', name: 'Robin Kool', nickname: 'ropz', role: 'Lurker', nationality: 'EE' },
      { id: 'faze-5', name: 'Helvijs Saukants', nickname: 'broky', role: 'AWPer', nationality: 'LV' },
    ];
  }

  return [];
}

/**
 * Retorna las emisiones oficiales y canales en directo del torneo.
 */
export function getDefaultStreams(game: SportCategory, _leagueName?: string): MatchStream[] {
  switch (game) {
    case 'VALORANT':
      return [
        {
          name: 'VALORANT España Oficial (Twitch)',
          language: 'es',
          rawUrl: 'https://www.twitch.tv/valorant_es',
          embedUrl: 'https://player.twitch.tv/?channel=valorant_es',
          official: true,
          platform: 'twitch',
        },
        {
          name: 'VALORANT Champions Tour (English Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/valorant',
          embedUrl: 'https://player.twitch.tv/?channel=valorant',
          official: true,
          platform: 'twitch',
        },
        {
          name: 'VCT Official Broadcast (YouTube)',
          language: 'en',
          rawUrl: 'https://www.youtube.com/@valorantesports',
          official: true,
          platform: 'youtube',
        },
      ];
    case 'LOL':
      return [
        {
          name: 'LVPes LoL (Twitch Castellano)',
          language: 'es',
          rawUrl: 'https://www.twitch.tv/lvpes',
          embedUrl: 'https://player.twitch.tv/?channel=lvpes',
          official: true,
          platform: 'twitch',
        },
        {
          name: 'Riot Games LEC (Twitch English)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/lec',
          embedUrl: 'https://player.twitch.tv/?channel=lec',
          official: true,
          platform: 'twitch',
        },
      ];
    case 'CS2':
      return [
        {
          name: 'ESL CS (Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/eslcs',
          embedUrl: 'https://player.twitch.tv/?channel=eslcs',
          official: true,
          platform: 'twitch',
        },
        {
          name: 'BLAST Premier (Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/blastpremier',
          embedUrl: 'https://player.twitch.tv/?channel=blastpremier',
          official: true,
          platform: 'twitch',
        },
      ];
    case 'R6':
      return [
        {
          name: 'Rainbow6 Oficial (Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/rainbow6',
          embedUrl: 'https://player.twitch.tv/?channel=rainbow6',
          official: true,
          platform: 'twitch',
        },
      ];
    case 'DOTA2':
      return [
        {
          name: 'ESL Dota 2 Oficial (Twitch)',
          language: 'en',
          rawUrl: 'https://www.twitch.tv/esl_dota2',
          embedUrl: 'https://player.twitch.tv/?channel=esl_dota2',
          official: true,
          platform: 'twitch',
        },
      ];
    case 'FÚTBOL':
      return [
        {
          name: 'DAZN LaLiga',
          language: 'es',
          rawUrl: 'https://www.dazn.com/es-ES/home',
          official: true,
          platform: 'tv',
        },
        {
          name: 'Movistar Plus+ LaLiga',
          language: 'es',
          rawUrl: 'https://ver.movistarplus.es',
          official: true,
          platform: 'tv',
        },
      ];
    default:
      return [];
  }
}

/**
 * Genera el desglose mapa por mapa o juego por juego para esports.
 */
export function generateMatchGames(
  game: SportCategory,
  bestOf: number = 3,
  rawGames?: any[],
  oppA?: any,
  oppB?: any
): MatchMapGame[] {
  const mapPools: Record<string, string[]> = {
    VALORANT: ['Ascent', 'Bind', 'Haven', 'Sunset', 'Abyss'],
    CS2: ['Mirage', 'Inferno', 'Nuke', 'Dust II', 'Ancient'],
    LOL: ['Juego 1', 'Juego 2', 'Juego 3', 'Juego 4', 'Juego 5'],
    R6: ['Clubhouse', 'Oregon', 'Border', 'Bank', 'Chalet'],
    DOTA2: ['Partida 1', 'Partida 2', 'Partida 3', 'Partida 4', 'Partida 5'],
  };

  // Juegos cuyos marcadores por mapa son rondas (no kills): solo esos muestran
  // "13-10" en la ficha y en las notificaciones.
  const roundScoreGames: SportCategory[] = ['VALORANT', 'CS2', 'R6'];

  const pool = mapPools[game] || ['Mapa 1', 'Mapa 2', 'Mapa 3'];
  const total = bestOf || 3;
  const result: MatchMapGame[] = [];

  for (let i = 0; i < total; i++) {
    const rawG = rawGames && rawGames[i];
    let status: 'finished' | 'running' | 'not_started' = 'not_started';
    let winnerTeam: 'A' | 'B' | undefined;
    let duration: string | undefined;
    let scoreA: number | undefined;
    let scoreB: number | undefined;

    if (rawG) {
      if (rawG.status === 'finished') status = 'finished';
      else if (rawG.status === 'running') status = 'running';

      if (rawG.winner && rawG.winner.id) {
        if (oppA && rawG.winner.id === oppA.id) winnerTeam = 'A';
        else if (oppB && rawG.winner.id === oppB.id) winnerTeam = 'B';
      }
      if (rawG.length) {
        duration = `${Math.round(rawG.length / 60)} min`;
      }

      // Marcador del mapa (PandaScore: results[] con team_id + score).
      if (roundScoreGames.includes(game) && Array.isArray(rawG.results)) {
        const resA =
          rawG.results.find((r: any) => oppA && r?.team_id === oppA.id) || rawG.results[0];
        const resB =
          rawG.results.find((r: any) => oppB && r?.team_id === oppB.id) || rawG.results[1];
        if (resA && typeof resA.score === 'number') scoreA = resA.score;
        if (resB && typeof resB.score === 'number') scoreB = resB.score;
      }
    }

    result.push({
      position: i + 1,
      // Nombre real del mapa si la fuente lo trae (p. ej. "Haven"); si no, pool.
      mapName: rawG?.map?.name || pool[i % pool.length],
      status,
      winnerTeam,
      duration,
      scoreA,
      scoreB,
    });
  }

  return result;
}
