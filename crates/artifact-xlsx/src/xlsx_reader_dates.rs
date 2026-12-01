use serde_json::{Value, json};

pub(super) fn excel_serial_to_json(value: f64) -> Value {
    if value.fract() == 0.0 && value >= i64::MIN as f64 && value <= i64::MAX as f64 {
        json!(value as i64)
    } else {
        json!(value)
    }
}

pub fn iso_datetime_to_excel_serial(value: &str, uses_1904_epoch: bool) -> Option<f64> {
    if let Some((date, time)) = value.split_once('T') {
        return Some(iso_date_to_serial(date, uses_1904_epoch)? + iso_time_to_fraction(time)?);
    }
    if value.as_bytes().get(4) == Some(&b'-') && value.as_bytes().get(7) == Some(&b'-') {
        return iso_date_to_serial(value, uses_1904_epoch);
    }
    iso_time_to_fraction(value)
}

fn iso_date_to_serial(value: &str, uses_1904_epoch: bool) -> Option<f64> {
    if value.len() != 10 {
        return None;
    }
    if !value.bytes().enumerate().all(|(index, byte)| {
        if index == 4 || index == 7 {
            byte == b'-'
        } else {
            byte.is_ascii_digit()
        }
    }) {
        return None;
    }
    let year = value.get(0..4)?.parse::<i32>().ok()?;
    let month = value.get(5..7)?.parse::<u32>().ok()?;
    let day = value.get(8..10)?.parse::<u32>().ok()?;
    if !(1..=9999).contains(&year) || !(1..=12).contains(&month) {
        return None;
    }
    let leap_year = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days_in_month = match month {
        2 if leap_year => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    if !(1..=days_in_month).contains(&day) {
        return None;
    }

    let days = days_from_civil(year, month, day);
    if uses_1904_epoch {
        return Some((days - days_from_civil(1904, 1, 1)) as f64);
    }
    let excel_serial = days - days_from_civil(1899, 12, 31);
    Some(
        (excel_serial
            + if (year, month, day) >= (1900, 3, 1) {
                1
            } else {
                0
            }) as f64,
    )
}

fn iso_time_to_fraction(value: &str) -> Option<f64> {
    let mut parts = value.split(':');
    let hour_text = parts.next()?;
    let minute_text = parts.next()?;
    if !hour_text.bytes().all(|byte| byte.is_ascii_digit())
        || !minute_text.bytes().all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    let hour = hour_text.parse::<u32>().ok()?;
    let minute = minute_text.parse::<u32>().ok()?;
    let second_part = parts.next()?;
    if parts.next().is_some() || !(0..=23).contains(&hour) || !(0..=59).contains(&minute) {
        return None;
    }
    let (second, fraction) = second_part
        .split_once('.')
        .map_or((second_part, None), |(second, fraction)| {
            (second, Some(fraction))
        });
    if !second.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let second = second.parse::<u32>().ok()?;
    if second > 59 {
        return None;
    }
    let fractional_second = if let Some(fraction) = fraction {
        if fraction.is_empty()
            || fraction.len() > 9
            || !fraction.bytes().all(|byte| byte.is_ascii_digit())
        {
            return None;
        }
        format!("0.{fraction}").parse::<f64>().ok()?
    } else {
        0.0
    };
    let seconds = (hour * 3600 + minute * 60 + second) as f64 + fractional_second;
    Some(seconds / 86_400.0)
}

fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let adjusted_year = year - if month <= 2 { 1 } else { 0 };
    let era = adjusted_year.div_euclid(400);
    let year_of_era = adjusted_year - era * 400;
    let adjusted_month = month as i32 + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * adjusted_month + 2) / 5 + day as i32 - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    i64::from(era) * 146_097 + i64::from(day_of_era)
}
