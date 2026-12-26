// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IWPLS is IERC20 {
    function deposit() external payable;
    function withdraw(uint256) external;
}

interface IPRGX is IERC20 {
    function burn(uint256) external;
}

interface IRouter {
    function factory() external view returns (address);
    function getAmountsOut(uint256, address[] calldata) external view returns (uint256[] memory);
}

interface IFactory {
    function getPair(address, address) external view returns (address);
}

interface IPair {
    function getReserves() external view returns (uint112, uint112, uint32);
    function swap(uint256, uint256, address, bytes calldata) external;
}

/// @title PurgeXFees
/// @notice Swaps through one of four fixed exchanges and keeps a small, fixed fee:
/// 0.3% on swaps, 1% when clearing out junk. Fees can only ever become PRGX, and that PRGX
/// can only be split two ways: half is burned, half goes to a fixed rewards wallet. NOT AUDITED.
///
/// What the owner can do: choose when and on which exchange collected fees are turned into PRGX.
/// What the owner cannot do: change the fees or the split, withdraw anything else, touch what
/// people swap, or stop them. It only ever moves tokens of the person calling it.
contract PurgeXFees is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant SWAP_FEE = 30; // out of 10,000
    uint256 public constant JUNK_FEE = 100;

    IPRGX public immutable prgx;
    IWPLS public immutable wpls;
    address public immutable rewardsWallet;
    address private immutable r1;
    address private immutable r2;
    address private immutable r3;
    address private immutable r4;

    event Swapped(address indexed user, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut, address feeToken, uint256 fee);
    event Bought(address indexed token, uint256 amount, uint256 prgxOut);
    event Split(uint256 burned, uint256 toRewards);

    error Expired();
    error BadPath();
    error UnknownRouter();
    error ZeroAmount();
    error TooLittle(uint256 out);
    error PaymentFailed();
    error OnlyWPLS();

    constructor(IPRGX prgx_, IWPLS wpls_, address[4] memory routers, address rewardsWallet_, address owner_) Ownable(owner_) {
        if (rewardsWallet_ == address(0)) revert ZeroAmount();
        prgx = prgx_;
        wpls = wpls_;
        rewardsWallet = rewardsWallet_;
        (r1, r2, r3, r4) = (routers[0], routers[1], routers[2], routers[3]);
    }

    receive() external payable {
        if (msg.sender != address(wpls)) revert OnlyWPLS();
    }

    // ---------------------------------------------------------------- people

    /// @param path     First token to last. Start with WPLS and send PLS to pay in PLS. Ending in WPLS pays out PLS.
    /// @param amountIn Ignored when PLS is sent: the amount sent is used.
    /// @param minOut   Least to receive after the fee. This is what protects you from bad prices.
    /// @param junk     True for the junk clear-out, which has the 1% fee.
    function swap(address router, address[] calldata path, uint256 amountIn, uint256 minOut, bool junk, uint256 deadline)
        external
        payable
        nonReentrant
        returns (uint256 out)
    {
        if (block.timestamp > deadline) revert Expired();
        (IERC20 tokenIn, IERC20 tokenOut) = _ends(router, path);
        if (msg.value > 0) {
            if (address(tokenIn) != address(wpls)) revert BadPath();
            amountIn = msg.value;
            wpls.deposit{value: amountIn}();
        }
        if (amountIn == 0) revert ZeroAmount();

        // Take the fee in PLS or PRGX when either side is one of them, else in the token paid with.
        uint256 bps = junk ? JUNK_FEE : SWAP_FEE;
        bool feeFirst = _core(tokenIn) || !_core(tokenOut);
        uint256 fee = feeFirst ? (amountIn * bps) / 10_000 : 0;
        address first = _pair(router, path[0], path[1]);
        if (msg.value > 0) {
            IERC20(address(wpls)).safeTransfer(first, amountIn - fee);
        } else {
            if (fee > 0) tokenIn.safeTransferFrom(msg.sender, address(this), fee);
            tokenIn.safeTransferFrom(msg.sender, first, amountIn - fee); // straight to the pool, so a transfer tax applies once
        }

        out = _run(router, path);
        if (!feeFirst) {
            fee = (out * bps) / 10_000;
            out -= fee;
        }
        if (out == 0 || out < minOut) revert TooLittle(out);
        if (address(tokenOut) == address(wpls)) {
            wpls.withdraw(out);
            (bool ok,) = msg.sender.call{value: out}("");
            if (!ok) revert PaymentFailed();
        } else {
            tokenOut.safeTransfer(msg.sender, out);
        }
        emit Swapped(msg.sender, address(tokenIn), address(tokenOut), amountIn, out, address(feeFirst ? tokenIn : tokenOut), fee);
    }

    /// @notice Burn half the PRGX held here and send the other half to the rewards wallet. Anyone may call it.
    function split() external nonReentrant {
        _split();
    }

    // ---------------------------------------------------------------- owner

    /// @notice Turn collected fees into PRGX and split it. Only the owner, so nobody can force a sale at a bad price.
    function buy(address router, address[] calldata path, uint256 amount, uint256 minOut, uint256 deadline) external onlyOwner nonReentrant {
        if (block.timestamp > deadline) revert Expired();
        (IERC20 token, IERC20 last) = _ends(router, path);
        if (address(last) != address(prgx) || address(token) == address(prgx)) revert BadPath();
        if (amount == 0) revert ZeroAmount();
        token.safeTransfer(_pair(router, path[0], path[1]), amount);
        uint256 out = _run(router, path);
        if (out < minOut) revert TooLittle(out);
        emit Bought(address(token), amount, out);
        _split();
    }

    // ---------------------------------------------------------------- internal

    function _split() private {
        uint256 all = prgx.balanceOf(address(this));
        if (all < 2) revert ZeroAmount();
        uint256 half = all / 2;
        prgx.burn(half);
        IERC20(address(prgx)).safeTransfer(rewardsWallet, all - half);
        emit Split(half, all - half);
    }

    function _core(IERC20 t) private view returns (bool) {
        return address(t) == address(wpls) || address(t) == address(prgx);
    }

    function _ends(address router, address[] calldata path) private view returns (IERC20, IERC20) {
        if (router != r1 && router != r2 && router != r3 && router != r4) revert UnknownRouter();
        uint256 n = path.length;
        if (n < 2 || n > 5 || path[0] == path[n - 1]) revert BadPath();
        return (IERC20(path[0]), IERC20(path[n - 1]));
    }

    function _pair(address router, address a, address b) private view returns (address pair) {
        pair = IFactory(IRouter(router).factory()).getPair(a, b);
        if (pair == address(0)) revert BadPath();
    }

    /// The first pool already holds the tokens. Walks the path the way the exchanges' own routers do for
    /// tokens with a transfer tax, asking the exchange for each price so its own trading fee applies.
    /// Returns what arrived here.
    function _run(address router, address[] calldata path) private returns (uint256) {
        IERC20 last = IERC20(path[path.length - 1]);
        uint256 before = last.balanceOf(address(this));
        for (uint256 i; i < path.length - 1; ++i) {
            (address a, address b) = (path[i], path[i + 1]);
            address pair = _pair(router, a, b);
            uint256 got;
            {
                (uint256 r0, uint256 r1_,) = IPair(pair).getReserves();
                got = IERC20(a).balanceOf(pair) - (a < b ? r0 : r1_);
            }
            uint256 out = IRouter(router).getAmountsOut(got, path[i:i + 2])[1];
            address to = i + 2 < path.length ? _pair(router, b, path[i + 2]) : address(this);
            IPair(pair).swap(a < b ? 0 : out, a < b ? out : 0, to, "");
        }
        return last.balanceOf(address(this)) - before;
    }
}
