// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

interface IWPLS is IERC20 {
    function deposit() external payable;
    function withdraw(uint256) external;
}

interface IFactory {
    function getPair(address, address) external view returns (address);
}

interface IPair {
    function token0() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
}

interface IRouter {
    function swapExactTokensForTokens(uint256, uint256, address[] calldata, address, uint256) external returns (uint256[] memory);
    function addLiquidity(address, address, uint256, uint256, uint256, uint256, address, uint256) external returns (uint256, uint256, uint256);
}

/// @title PurgeXZap
/// @notice Join a PRGX pool on PulseX V2 with a single token, in one transaction.
/// It swaps just enough of what you send into the other side, adds both to the pool,
/// sends the pool share to you and returns anything left over.
/// No owner, no fee, no settings. It holds nothing between transactions. NOT AUDITED.
/// Tokens that take a cut on transfer are not supported.
contract PurgeXZap is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // PulseX V2 takes 0.29% of each swap.
    uint256 private constant N = 9971;
    uint256 private constant D = 10000;

    IERC20 public immutable prgx;
    IWPLS public immutable wpls;
    IFactory public immutable factory;
    IRouter public immutable router;

    event Zapped(address indexed user, address indexed coin, address tokenIn, uint256 amountIn, uint256 share);

    error Expired();
    error NoPool();
    error WrongToken();
    error ZeroAmount();
    error TooLittle(uint256 share);
    error RefundFailed();

    constructor(IERC20 prgx_, IWPLS wpls_, IFactory factory_, IRouter router_) {
        prgx = prgx_;
        wpls = wpls_;
        factory = factory_;
        router = router_;
    }

    receive() external payable {
        if (msg.sender != address(wpls)) revert WrongToken();
    }

    /// @param coin     The token paired with PRGX (WPLS for the PLS pool).
    /// @param tokenIn  PRGX, `coin`, or address(0) when sending PLS.
    /// @param amountIn Ignored for PLS: the amount sent is used.
    /// @param minShare Least pool share to accept. This is what protects you from bad prices.
    function zap(address coin, address tokenIn, uint256 amountIn, uint256 minShare, uint256 deadline)
        external
        payable
        nonReentrant
        returns (uint256 share)
    {
        if (block.timestamp > deadline) revert Expired();
        address pair = factory.getPair(address(prgx), coin);
        if (pair == address(0)) revert NoPool();

        address have = tokenIn;
        if (tokenIn == address(0)) {
            amountIn = msg.value;
            if (amountIn == 0) revert ZeroAmount();
            wpls.deposit{value: amountIn}();
            have = coin;
            if (coin != address(wpls)) _swap(address(wpls), coin, amountIn);
        } else {
            if (msg.value != 0 || (tokenIn != address(prgx) && tokenIn != coin)) revert WrongToken();
            if (amountIn == 0) revert ZeroAmount();
            IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        }

        share = _join(pair, have, have == coin ? address(prgx) : coin);
        if (share < minShare) revert TooLittle(share);
        emit Zapped(msg.sender, coin, tokenIn, amountIn, share);
    }

    /// Swap part of `have` into `want`, add both to the pool, refund the rest.
    function _join(address pair, address have, address want) private returns (uint256 share) {
        {
            (uint112 r0, uint112 r1,) = IPair(pair).getReserves();
            uint256 part = swapAmount(IPair(pair).token0() == have ? r0 : r1, IERC20(have).balanceOf(address(this)));
            if (part == 0) revert ZeroAmount();
            _swap(have, want, part);
        }
        uint256 a = IERC20(have).balanceOf(address(this));
        uint256 b = IERC20(want).balanceOf(address(this));
        IERC20(have).forceApprove(address(router), a);
        IERC20(want).forceApprove(address(router), b);
        (,, share) = router.addLiquidity(have, want, a, b, 0, 0, msg.sender, block.timestamp);
        IERC20(have).forceApprove(address(router), 0);
        IERC20(want).forceApprove(address(router), 0);
        _refund(have);
        _refund(want);
    }

    /// @notice How much of `amount` to swap so that both sides match the pool afterwards.
    function swapAmount(uint256 reserve, uint256 amount) public pure returns (uint256) {
        uint256 k = D + N;
        return (Math.sqrt(reserve * (reserve * k * k + 4 * D * N * amount)) - reserve * k) / (2 * N);
    }

    function _swap(address from, address to, uint256 amount) private {
        address[] memory path = new address[](2);
        path[0] = from;
        path[1] = to;
        IERC20(from).forceApprove(address(router), amount);
        // The minimum is checked once, on the final share.
        router.swapExactTokensForTokens(amount, 0, path, address(this), block.timestamp);
    }

    function _refund(address token) private {
        uint256 left = IERC20(token).balanceOf(address(this));
        if (left == 0) return;
        if (token == address(wpls)) {
            wpls.withdraw(left);
            (bool ok,) = msg.sender.call{value: left}("");
            if (!ok) revert RefundFailed();
        } else {
            IERC20(token).safeTransfer(msg.sender, left);
        }
    }
}
