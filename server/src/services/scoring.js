import { appConfig } from '../config.js';

const scoringRules = appConfig.rules.points;

function findBand(bands, value, thresholdValue, thresholdKey) {
  return bands.find((band) => {
    if (thresholdKey && thresholdValue < (band[thresholdKey] ?? 0)) {
      return false;
    }

    if (band.min !== undefined && value < band.min) {
      return false;
    }

    if (band.max !== undefined && value > band.max) {
      return false;
    }

    return true;
  });
}

function getStrikeRatePoints(batting) {
  if (!batting.balls) {
    return 0;
  }

  const band = findBand(scoringRules.strike_rate, batting.strikeRate, batting.balls, 'min_balls');
  return band?.points || 0;
}

function getEconomyRatePoints(bowling) {
  if (!bowling.overs) {
    return 0;
  }

  const band = findBand(scoringRules.economy_rate, bowling.economy, bowling.overs, 'min_overs');
  return band?.points || 0;
}

function getBattingPoints(player) {
  const { batting } = player;
  let total = batting.runs * scoringRules.run;
  total += batting.fours * scoringRules.boundary;
  total += batting.sixes * scoringRules.six;

  if (batting.runs >= 100) {
    total += scoringRules.century;
  } else if (batting.runs >= 50) {
    total += scoringRules.half_century;
  }

  if (batting.runs === 0 && batting.dismissal && !batting.dismissal.toLowerCase().includes('not out')) {
    total += scoringRules.duck;
  }

  total += getStrikeRatePoints(batting);
  return total;
}

function getBowlingPoints(player) {
  const { bowling } = player;
  let total = bowling.wickets * scoringRules.wicket;

  if (bowling.wickets >= 5) {
    total += scoringRules.five_wicket_haul;
  } else if (bowling.wickets >= 4) {
    total += scoringRules.four_wicket_haul;
  } else if (bowling.wickets >= 3) {
    total += scoringRules.three_wicket_haul;
  }

  total += bowling.maidens * scoringRules.maiden_over;
  total += getEconomyRatePoints(bowling);
  return total;
}

function getFieldingPoints(player) {
  const { fielding } = player;
  return (
    fielding.catches * scoringRules.catch +
    (fielding.stumpings + fielding.directRunOuts) * scoringRules.stumping_or_direct_run_out +
    fielding.runOutAssists * scoringRules.run_out_assist
  );
}

export function calculatePlayerPoints(player) {
  const battingPoints = getBattingPoints(player);
  const bowlingPoints = getBowlingPoints(player);
  const fieldingPoints = getFieldingPoints(player);
  const total = battingPoints + bowlingPoints + fieldingPoints;

  return {
    total,
    battingPoints,
    bowlingPoints,
    fieldingPoints,
  };
}
