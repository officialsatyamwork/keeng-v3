"""Salon service GST. Prices may include 5% GST or add it on top.

Inclusive: ₹300 → base ₹285.71 + GST ₹14.29, customer pays ₹300.
Exclusive: GST is added to the listed price. Tax is never added twice.
Discounts come off the amount the guest pays.
"""

SERVICE_GST_RATE = 5.0


def money(value) -> float:
    return round(float(value or 0), 2)


def split_inclusive(price, rate) -> tuple[float, float]:
    """Return (base, gst) from a GST-inclusive amount."""
    gross = money(price)
    rate = float(rate or 0)
    if not rate:
        return gross, 0.0
    tax = money(gross * rate / (100 + rate))
    return money(gross - tax), tax


def gross_from_net(net, rate) -> float:
    """Turn a pre-GST amount back into the payable price."""
    amount = money(net)
    rate = float(rate or 0)
    if not rate:
        return amount
    return money(amount + money(amount * rate / 100))


def net_unit(price, rate, included: bool) -> float:
    """Bill lines store the price before GST."""
    amount = money(price)
    if included and float(rate or 0):
        return split_inclusive(amount, rate)[0]
    return amount


def payable(price, rate, included: bool) -> float:
    """Amount the guest pays. GST is added only when the listed price excludes it."""
    amount = money(price)
    rate = float(rate or 0)
    if included or not rate:
        return amount
    return money(amount + money(amount * rate / 100))


def bill_total(subtotal, discount) -> float:
    """Guest pays the payable subtotal minus the discount. GST is already inside that amount."""
    return money(money(subtotal) - money(discount))


def _line_payable(net, qty, rate, included, listed) -> float:
    if included and listed is not None:
        return money(listed)
    base = money(net * qty)
    if included or rate:
        return gross_from_net(base, rate) if rate else base
    return base


def price_lines(
    raw: list[tuple],
    discount_percent: float,
    discount_amount: float | None = None,
) -> tuple[float, float, float, list[float]]:
    """Return payable subtotal, discount, gst, and each line total.

    Each row is (net_unit, qty, rate) or (net_unit, qty, rate, gst_included, listed_gross).
    Subtotal is what the guest would pay before discount. A ₹50 discount on ₹444
    leaves ₹394, then GST is split out of that remaining payable amount.
    """
    rows = []
    for item in raw:
        net, qty, rate = money(item[0]), int(item[1]), float(item[2] or 0)
        included = bool(item[3]) if len(item) > 3 else False
        listed = money(item[4]) if len(item) > 4 and item[4] is not None else None
        rows.append((net, qty, rate, included, listed))

    pays = [_line_payable(net, qty, rate, included, listed) for net, qty, rate, included, listed in rows]
    subtotal = money(sum(pays))
    if discount_amount is not None:
        discount = money(min(subtotal, max(0.0, float(discount_amount or 0))))
    else:
        discount = money(subtotal * float(discount_percent or 0) / 100)
    remaining = bill_total(subtotal, discount)
    totals: list[float] = []
    gst = 0.0
    allocated = 0.0
    last = len(rows) - 1
    for index, ((_net, _qty, rate, _included, _listed), pay) in enumerate(zip(rows, pays, strict=True)):
        if index == last:
            share = money(remaining - allocated)
        else:
            share = 0.0 if subtotal == 0 else money(pay / subtotal * remaining)
            allocated = money(allocated + share)
        tax = split_inclusive(share, rate)[1] if rate else 0.0
        gst = money(gst + tax)
        totals.append(share)
    return subtotal, discount, gst, totals
